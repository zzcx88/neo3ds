using static Neo3dsConverter.Lang;
using System.IO.Compression;
using System.Text;
using ZstdSharp;

namespace Neo3dsConverter;

/// <summary>
/// Writes the files the engine's loader.c expects into romfs/game/.
/// Sprites are converted to gngeo's packed 4bpp tile format and zstd-compressed
/// in fixed-size blocks so the 3DS can keep them all in RAM.
/// </summary>
public static class RomPack
{
    public const int SpriteBlockSize = 16384; // 128 tiles of 128 bytes; #123
    const uint SpriteCodecZstd = 2; // c.idx version = codec (1 was LZ4); see engine loader.c
    // #123: zstd's window never spans blocks, so the block size caps it; 16 KB packs better and
    // faster than 4 KB did. The size travels in c.idx, so CIAs made with 4 KB blocks still load.
    const int ZstdLevel = 12;

    public sealed record Stats(int Tiles, long SpriteRaw, long SpritePacked, long TotalBytes);

    public static Stats Write(MameGame game, RomSet rom, string biosZip, string gameDir, Action<string> log, bool? startMvs = null,
        Region region = Region.Europe)
    {
        Directory.CreateDirectory(gameDir);
        using var bios = new ZipSet(biosZip);

        var regions = BuildRegions(game, rom);
        byte[] Need(string name) => regions.TryGetValue(name, out var r) ? r
            : throw new ConverterException(FailureKind.GameDb, $"{game.Name}: " + L($"{name} 영역이 없습니다.", $"no {name} region.")) { Set = game.Name };

        // MAME keeps the 68k program big-endian; the engine wants the dump's little-endian words.
        var program = Need("maincpu");
        for (int i = 0; i + 1 < program.Length; i += 2) (program[i], program[i + 1]) = (program[i + 1], program[i]);
        if (game.Cart != "rom") log(L("  암호 해독 중...", "  Decrypting..."));
        var sma = Protection.Apply(game.Cart, regions);
        GameDb.PatchFor(game)?.Invoke(program);
        File.WriteAllBytes(Path.Combine(gameDir, "p.bin"), program);
        File.WriteAllBytes(Path.Combine(gameDir, "s.bin"), Need("fixed"));
        WriteSmaConfig(Path.Combine(gameDir, "sma.bin"), sma);
        // fixbank.bin: the engine banks fix ROMs past 128KB the way this cart does
        string fixBank = Path.Combine(gameDir, "fixbank.bin");
        int bankType = Protection.FixBankType(game.Cart);
        if (bankType != 0) File.WriteAllBytes(fixBank, new[] { (byte)bankType });
        else File.Delete(fixBank);
        string pvc = Path.Combine(gameDir, "pvc.bin");
        if (Protection.IsPvc(game.Cart)) File.WriteAllBytes(pvc, new byte[] { 1 });
        else File.Delete(pvc);
        // MAME's audiocpu region holds the M1 ROM at 0 and again from 0x10000 (ROM_RELOAD), the second
        // copy overwriting the first above 64KB. The engine wants the ROM itself: take the reloaded copy.
        if (!regions.TryGetValue("m1", out var m1))
        {
            var audio = Need("audiocpu");
            var ops = game.Region("audiocpu")!.Ops;
            var reload = ops.FirstOrDefault(o => o.Kind == "reload");
            int start = reload?.A ?? 0, size = reload?.B ?? ops.First(o => o.Kind == "load").B;
            // Some bootlegs (svcplus) fill 0x10000 with ROM_COPY instead: the ROM runs from there to
            // the end of the loaded data.
            if (reload == null && ops.Any(o => o.Kind == "copy" && o.B == 0x10000))
            {
                start = 0x10000;
                size = ops.Max(o => o.Kind is "load" or "cont" ? o.A + o.B : o.Kind == "copy" ? o.B + o.C : 0) - start;
            }
            m1 = audio[start..Math.Min(start + size, audio.Length)];
        }
        File.WriteAllBytes(Path.Combine(gameDir, "m1.bin"), m1);
        File.WriteAllBytes(Path.Combine(gameDir, "v.bin"), Need("ymsnd:adpcma"));
        string vb = Path.Combine(gameDir, "vb.bin");
        if (regions.TryGetValue("ymsnd:adpcmb", out var adpcmb)) File.WriteAllBytes(vb, adpcmb);
        else File.Delete(vb);

        // Both a home (AES) and an arcade (MVS) BIOS when neogeo.zip has them, so the player can switch
        // in the app; biosmode.bin holds the default (1 = MVS). The MVS board also has its own fix ROM.
        var aes = GameDb.AesBios(region).FirstOrDefault(bios.Has);
        var mvs = GameDb.MvsBios(region).FirstOrDefault(bios.Has);
        if (aes == null && mvs == null) bios.FirstPresent(GameDb.Bios); /* throws: no BIOS at all */
        foreach (var b in new[] { aes, mvs })
            if (b != null)
                log($"  {(GameDb.IsAesBios(b) ? "AES" : "MVS")} BIOS: {b.Name} ({RegionName(GameDb.RegionOf(b))})" +
                    (GameDb.RegionOf(b) != region ? L($" - {RegionName(region)} 바이오스가 없어 대신 사용", $" - no {RegionName(region)} BIOS, used instead") : ""));
        WriteOrDelete(Path.Combine(gameDir, "bios_aes.bin"), aes == null ? null : bios.Read(aes));
        WriteOrDelete(Path.Combine(gameDir, "bios_mvs.bin"), mvs == null ? null : bios.Read(mvs));
        WriteOrDelete(Path.Combine(gameDir, "sfix.bin"), mvs == null ? null : bios.Read(GameDb.BiosFix));
        // Dev aid: NEO3DS_MVS_BIOS starts on the MVS BIOS, to match MAME's default (euro MVS) when comparing.
        var preferMvs = GameDb.NeedsMvsBios(game) || Environment.GetEnvironmentVariable("NEO3DS_MVS_BIOS") != null;
        // #418: the picked System is not a promise when neogeo.zip lacks that BIOS. Falling back
        // is right; doing it silently is what #417 ran into, so say it in the log either way.
        var choice = BiosChoice.Resolve(aes != null, mvs != null, startMvs, preferMvs);
        var mvsFirst = choice.Mvs;
        File.WriteAllBytes(Path.Combine(gameDir, "biosmode.bin"), new[] { (byte)(mvsFirst ? 1 : 0) });
        log(mvsFirst ? L("  시스템: MVS (아케이드)", "  System: MVS (arcade)") : L("  시스템: AES (가정용)", "  System: AES (home)"));
        if (BiosChoice.Warning(choice.Overridden,
                string.Join(" / ", GameDb.AesBios(region).Select(b => b.Name)),
                string.Join(" / ", GameDb.MvsBios(region).Select(b => b.Name))) is { } warning)
            log(warning);
        File.Delete(Path.Combine(gameDir, "bios.bin"));
        File.WriteAllBytes(Path.Combine(gameDir, "lo.bin"), bios.Read(GameDb.ZoomTable));

        log(L("  그래픽 변환 + 압축 중...", "  Converting and compressing graphics..."));
        var (tiles, raw, packed) = WriteSprites(Need("sprites"), gameDir);
        long total = Directory.GetFiles(gameDir).Sum(f => new FileInfo(f).Length);
        return new Stats(tiles, raw, packed, total);
    }

    public static string RegionName(Region r) => r switch
    {
        Region.Japan => L("일본", "Japan"),
        Region.Usa => L("미국", "USA"),
        _ => L("유럽·아시아", "Europe/Asia"),
    };

    /// <summary>sma.bin for the engine's loader.c: "NSMA", bank select address, the 6 source bits of
    /// the bank number (MAME bitswap order), two random number addresses, 64 bank offsets.</summary>
    static void WriteOrDelete(string path, byte[]? data)
    {
        if (data != null) File.WriteAllBytes(path, data);
        else File.Delete(path);
    }

    static void WriteSmaConfig(string path, SmaConfig? sma)
    {
        if (sma == null) { File.Delete(path); return; }
        using var w = new BinaryWriter(File.Create(path));
        w.Write("NSMA"u8);
        w.Write(sma.BankAddr);
        foreach (int b in sma.Bits) w.Write((byte)b);
        w.Write((short)0);
        w.Write(sma.RngAddr1);
        w.Write(sma.RngAddr2);
        foreach (int o in sma.Offsets) w.Write(o);
    }

    /// <summary>Replays MAME's ROM_LOAD steps into one buffer per region. maincpu ends up big-endian,
    /// as the 68k sees it.</summary>
    static Dictionary<string, byte[]> BuildRegions(MameGame game, RomSet rom)
    {
        var built = new Dictionary<string, byte[]>();
        foreach (var region in game.Regions)
        {
            var buf = new byte[region.Size];
            byte[] data = Array.Empty<byte>();
            string flag = "";
            int pos = 0;
            foreach (var op in region.Ops)
            {
                switch (op.Kind)
                {
                    case "load":
                        data = rom.Read(op.File, op.Crc, game.Name);
                        flag = op.Flag;
                        pos = 0;
                        Place(buf, flag, data, ref pos, op.A, op.B);
                        break;
                    case "cont":
                        Place(buf, flag, data, ref pos, op.A, op.B);
                        break;
                    case "reload":
                        pos = 0;
                        Place(buf, flag, data, ref pos, op.A, op.B);
                        break;
                    case "ignore":
                        pos += op.A;
                        break;
                    case "fill":
                        buf.AsSpan(op.A, Math.Min(op.B, buf.Length - op.A)).Fill((byte)op.C);
                        break;
                    case "copy":
                        (op.Src == region.Name ? buf : built[op.Src]).AsSpan(op.A, op.C).CopyTo(buf.AsSpan(op.B));
                        break;
                }
            }
            built[region.Name] = buf;
        }
        return built;
    }

    /// <summary>Copies <paramref name="size"/> bytes of a ROM file into a region, interleaved as the load flag says.</summary>
    static void Place(byte[] buf, string flag, byte[] data, ref int pos, int offset, int size)
    {
        size = Math.Min(size, data.Length - pos);
        switch (flag)
        {
            case "":
                data.AsSpan(pos, size).CopyTo(buf.AsSpan(offset));
                break;
            case "16b":
                for (int i = 0; i < size; i++) buf[offset + 2 * i] = data[pos + i];
                break;
            case "32b":
                for (int i = 0; i < size; i++) buf[offset + 4 * i] = data[pos + i];
                break;
            case "16ws":
                for (int i = 0; i < size; i++) buf[(offset + i) ^ 1] = data[pos + i];
                break;
            case "32ws":
                for (int i = 0; i < size; i++) buf[offset + (i >> 1) * 4 + ((i & 1) ^ 1)] = data[pos + i];
                break;
            default:
                throw new ConverterException(FailureKind.GameDb, "unknown load flag " + flag);
        }
        pos += size;
    }

    static (int tiles, long raw, long packed) WriteSprites(byte[] gfx, string gameDir)
    {
        // MAME's sprite region already has each C ROM pair byte-interleaved (odd chip -> even bytes).
        int tiles = gfx.Length / 128;
        var usage = new uint[(tiles + 15) / 16];
        Parallel.For(0, tiles, ParallelLimit.Options, t =>
        {
            if (ConvertTile(gfx, t))
                Interlocked.Or(ref usage[t >> 4], 1u << ((t & 15) * 2)); // TILE_INVISIBLE = 1
        });

        int blocks = gfx.Length / SpriteBlockSize;
        var packedBlocks = new byte[blocks][];
        using var compressors = new ThreadLocal<Compressor>(() => new Compressor(ZstdLevel), trackAllValues: true);
        Parallel.For(0, blocks, ParallelLimit.Options, i =>
        {
            packedBlocks[i] = compressors.Value!.Wrap(gfx.AsSpan(i * SpriteBlockSize, SpriteBlockSize)).ToArray();
        });
        foreach (var c in compressors.Values) c.Dispose();

        long packed = 0;
        using (var pak = File.Create(Path.Combine(gameDir, "c.pak")))
            foreach (var b in packedBlocks) { pak.Write(b); packed += b.Length; }

        using (var idx = new BinaryWriter(File.Create(Path.Combine(gameDir, "c.idx"))))
        {
            idx.Write(Encoding.ASCII.GetBytes("NEOC"));
            idx.Write(SpriteCodecZstd);
            idx.Write((uint)tiles);
            idx.Write((uint)SpriteBlockSize);
            idx.Write((uint)blocks);
            uint off = 0;
            idx.Write(off);
            foreach (var b in packedBlocks) { off += (uint)b.Length; idx.Write(off); }
            foreach (var u in usage) idx.Write(u);
        }
        return (tiles, gfx.Length, packed);
    }

    /// <summary>
    /// gngeo roms.c convert_roms_tile: bitplanes -> one nibble per pixel, leftmost pixel
    /// in the high nibble, right 8-pixel half first. Returns true if the tile is fully transparent.
    /// </summary>
    static bool ConvertTile(byte[] g, int tileno)
    {
        int b = tileno << 7;
        Span<byte> swap = stackalloc byte[128];
        g.AsSpan(b, 128).CopyTo(swap);
        uint usedPens = 0;
        int o = b;
        for (int y = 0; y < 16; y++)
        {
            foreach (int half in stackalloc[] { 64, 0 })
            {
                uint dw = 0;
                int r = half + (y << 2);
                for (int x = 0; x < 8; x++)
                {
                    uint pen = (uint)(((swap[r + 3] >> x) & 1) << 3 | ((swap[r + 1] >> x) & 1) << 2 |
                                      ((swap[r + 2] >> x) & 1) << 1 | ((swap[r] >> x) & 1));
                    dw |= pen << ((7 - x) << 2);
                    usedPens |= 1u << (int)pen;
                }
                g[o++] = (byte)dw; g[o++] = (byte)(dw >> 8); g[o++] = (byte)(dw >> 16); g[o++] = (byte)(dw >> 24);
            }
        }
        return (usedPens & ~1u) == 0;
    }

    /// <summary>Looks up BIOS chips in neogeo.zip by CRC, falling back to file name.</summary>
    sealed class ZipSet : IDisposable
    {
        readonly ZipArchive zip;
        readonly string zipName;

        public ZipSet(string path)
        {
            zipName = Path.GetFileName(path);
            zip = ConverterException.OpenZip(path);
        }

        ZipArchiveEntry? Find(RomFile f) =>
            zip.Entries.FirstOrDefault(e => e.Crc32 == f.Crc && e.Length == f.Size) ??
            zip.Entries.FirstOrDefault(e => e.Name.Equals(f.Name, StringComparison.OrdinalIgnoreCase));

        public byte[] Read(RomFile f)
        {
            var e = Find(f) ?? throw new ConverterException(FailureKind.BiosRead,
                L($"{zipName}에 {f.Name} (CRC {f.Crc:x8}) 파일이 없습니다.", $"{zipName} has no {f.Name} (CRC {f.Crc:x8})."));
            var buf = RomSet.ReadEntry(e, FailureKind.BiosRead);
            if (e.Crc32 != f.Crc)
                throw new ConverterException(FailureKind.BiosRead,
                    L($"{e.Name}의 CRC가 다릅니다 ({e.Crc32:x8}, 기대값 {f.Crc:x8}). 다른 버전의 롬셋입니다.", $"{e.Name} has CRC {e.Crc32:x8}, expected {f.Crc:x8}: a different romset version."));
            return buf;
        }

        /// <summary>True when the zip holds this exact file (same CRC).</summary>
        public bool Has(RomFile f) => zip.Entries.Any(e => e.Crc32 == f.Crc && e.Length == f.Size);

        public RomFile FirstPresent(RomFile[] candidates)
        {
            foreach (var f in candidates)
                if (Find(f) != null) return f;
            throw new ConverterException(FailureKind.BiosRead,
                L("바이오스 파일이 없습니다: ", "No BIOS file: ") + string.Join(", ", candidates.Select(c => c.Name)));
        }

        public void Dispose() => zip.Dispose();
    }
}

/// <summary>
/// The zips a romset's chips can come from: the game's own zip, then its parent's zip in the same
/// folder (MAME "split" sets keep only a clone's changed chips). Chips are found by CRC, so file
/// names may differ; a merged parent zip holds its clones' chips too.
/// </summary>
public sealed class RomSet : IDisposable
{
    readonly List<ZipArchive> zips = new();
    readonly Dictionary<uint, ZipArchiveEntry> byCrc = new();
    readonly Dictionary<string, ZipArchiveEntry> byName = new(StringComparer.OrdinalIgnoreCase);

    public string Description { get; }

    public RomSet(params string[] paths)
    {
        foreach (var path in paths.Where(File.Exists).Distinct(StringComparer.OrdinalIgnoreCase))
        {
            var zip = ConverterException.OpenZip(path);
            zips.Add(zip);
            foreach (var e in zip.Entries)
            {
                if (e.Length == 0) continue;
                byCrc.TryAdd(e.Crc32, e);
                byName.TryAdd(e.Name, e);
            }
        }
        Description = string.Join(" + ", paths.Where(File.Exists).Select(Path.GetFileName).Distinct());
    }

    /// <summary>MAME marks undumped chips without a CRC; they load as empty.</summary>
    public bool Has(string name, uint? crc) => crc == null || byCrc.ContainsKey(crc.Value);

    /// <summary>
    /// The two reasons a romset does not fit, in one walk of the game DB (mirrors
    /// site/vendor/conv/zipset.js missingDetail): chips the zips do not have at all, and chips
    /// present by name with another CRC — a different romset version, not a missing file (#339).
    /// The name key is the one <see cref="Read"/> uses.
    /// </summary>
    public (IReadOnlyList<string> Missing, IReadOnlyList<string> Mismatch) MissingDetail(MameGame g)
    {
        var missing = new List<string>();
        var mismatch = new List<string>();
        foreach (var o in g.Regions.SelectMany(r => r.Ops).Where(o => o.Kind == "load"))
        {
            if (Has(o.File, o.Crc)) continue;
            (o.Crc != null && byName.ContainsKey(o.File) ? mismatch : missing).Add(o.File);
        }
        return (missing, mismatch);
    }

    public byte[] Read(string name, uint? crc, string game)
    {
        if (crc == null) return byName.TryGetValue(name, out var n) ? ReadEntry(n, FailureKind.ZipCorrupt) : Array.Empty<byte>();
        if (byCrc.TryGetValue(crc.Value, out var e)) return ReadEntry(e, FailureKind.ZipCorrupt);
        if (byName.TryGetValue(name, out var wrong))
            throw new ConverterException(FailureKind.CrcMismatch,
                L($"{wrong.Name}의 CRC가 다릅니다 ({wrong.Crc32:x8}, 기대값 {crc:x8}). {game}과(와) 다른 버전의 롬셋입니다.", $"{wrong.Name} has CRC {wrong.Crc32:x8}, expected {crc:x8}: not the {game} romset version."))
            { Set = game };
        throw new ConverterException(FailureKind.Missing,
            L($"{Description}에 {name} (CRC {crc:x8}) 파일이 없습니다.", $"{Description} has no {name} (CRC {crc:x8})."))
        { Set = game };
    }

    /// <summary>A damaged entry is a zip defect, not a missing chip (#328): the tag decides
    /// which sentence the reader gets, so the read site says what it was reading.</summary>
    internal static byte[] ReadEntry(ZipArchiveEntry e, FailureKind badZip)
    {
        try
        {
            using var s = e.Open();
            var buf = new byte[e.Length];
            s.ReadExactly(buf);
            return buf;
        }
        catch (Exception ex) when (ex is InvalidDataException or IOException)
        {
            throw new ConverterException(badZip, $"{e.FullName}: {ex.Message}", ex);
        }
    }

    public void Dispose()
    {
        foreach (var z in zips) z.Dispose();
    }
}
