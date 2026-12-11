using static Neo3dsConverter.Lang;
using System.Diagnostics;
using System.IO.Compression;
using System.Runtime.InteropServices;
using System.Text;

namespace Neo3dsConverter;

/// <summary>What to convert and how the installed title should look.</summary>
public sealed class CiaJob
{
    public required string RomZip { get; init; }
    public string? BiosZip { get; set; }
    /// <summary>The zip's name; it fixes the Title ID, so a rebuilt CIA installs over the old one.</summary>
    public required string RomName { get; init; }
    /// <summary>The MAME romset converted (may be a clone found inside a merged zip), or null if none fits.</summary>
    public MameGame? Game { get; init; }
    /// <summary>Why no romset could be used, when <see cref="Game"/> is null: raw detail for the log.</summary>
    public string? Problem { get; init; }
    /// <summary>The coded failure behind <see cref="Problem"/>; null when the job is convertible (#328).
    /// The windows show <see cref="FailureText.Plain(Exception)"/> instead of <see cref="Problem"/>.</summary>
    public ConverterException? Failure { get; init; }
    public required string Title { get; set; }
    public string Publisher { get; set; } = "SNK";
    public required string OutputDir { get; set; }
    /// <summary>Optional batch-only filename stem; it does not affect the installed Title ID.</summary>
    public string? OutputName { get; set; }
    /// <summary>Optional pictures for the HOME menu; generated from the title when null.</summary>
    public string? IconImage { get; set; }
    public string? BannerImage { get; set; }
    /// <summary>The system the game starts on: null = automatic (home AES, or arcade MVS for the carts
    /// that need it), false = AES, true = MVS. The player can switch it on the 3DS either way.</summary>
    public bool? StartMvs { get; set; }
    /// <summary>The region of the BIOSes put in (language, censorship such as Metal Slug's blood).</summary>
    public Region Region { get; set; }

    /// <summary>The catalog romset a batch row may name (#329): the picked game, else the job's
    /// own verdict, else the coded failure. A zip name that is not a romset collapses to 'game'
    /// in <see cref="FailureText"/>, so the user's file name cannot reach a summary.</summary>
    public string? FailureSet(Exception? ex = null) =>
        Game?.Name ?? Failure?.Set ?? (ex as ConverterException)?.Set;

    /// <summary>The plain cause+action line for a job that cannot be converted (#328). A job built
    /// outside <see cref="FromRomZip"/> may carry only <see cref="Problem"/>; that detail is the
    /// log's, so the reader still gets the neutral line rather than a possible file name.</summary>
    public string ProblemText => FailureText.Plain(Failure);

    /// <param name="set">A romset to use instead of picking one (e.g. a clone inside a merged zip).</param>
    public static CiaJob FromRomZip(string romZip, string? set = null)
    {
        string full = Path.GetFullPath(romZip);
        string dir = Path.GetDirectoryName(full)!;
        string name = Path.GetFileNameWithoutExtension(full).ToLowerInvariant();
        string bios = Path.Combine(dir, "neogeo.zip");
        var (game, problem, failure) = PickGame(name, full, set);
        return new CiaJob
        {
            RomZip = full,
            BiosZip = File.Exists(bios) ? bios : null,
            RomName = name,
            Game = game,
            Problem = problem,
            Failure = failure,
            Title = game?.Title ?? GameDb.Find(name)?.Title ?? name.ToUpperInvariant(),
            Publisher = game?.Maker ?? "SNK",
            OutputDir = dir,
        };
    }

    /// <summary>#436: the GUI loader's variant of <see cref="FromRomZip"/> that never throws.
    /// A bad path or a zip the archiver cannot open used to escape an event handler and end the
    /// app; here it becomes an unconvertible job, so a single pick shows the failure and a batch
    /// counts that game as failed and keeps going. The job carries the raw detail in
    /// <see cref="Problem"/> for the log and the coded failure when the throw site had one.</summary>
    public static CiaJob TryFromRomZip(string romZip, string? set = null)
    {
        try { return FromRomZip(romZip, set); }
        catch (Exception ex)
        {
            string name = "";
            string? dir = null;
            try
            {
                string full = Path.GetFullPath(romZip);
                name = Path.GetFileNameWithoutExtension(full).ToLowerInvariant();
                dir = Path.GetDirectoryName(full);
            }
            catch (Exception) { /* best effort: the job below still carries the original failure */ }
            return new CiaJob
            {
                RomZip = romZip,
                BiosZip = null,
                RomName = name,
                Game = null,
                Problem = ex.Message,
                Failure = ex as ConverterException,
                Title = name.Length > 0 ? GameDb.Find(name)?.Title ?? name.ToUpperInvariant() : "",
                OutputDir = dir ?? OutputFolder.DefaultDir(),
            };
        }
    }

    /// <summary>Zips a romset's chips may come from: its own, its parent's, and the zip named after the parent.</summary>
    public static string[] ZipsFor(MameGame g, string dir, string zipName) =>
        ZipsFor(g, Path.Combine(dir, zipName + ".zip"));

    /// <summary>Search the selected ZIP first, preserving its actual path and case.</summary>
    public static string[] ZipsFor(MameGame g, string selectedZip)
    {
        string dir = Path.GetDirectoryName(selectedZip)!;
        var paths = new List<string> { selectedZip, Path.Combine(dir, g.Name + ".zip") };
        if (g.Parent != null) paths.Add(Path.Combine(dir, g.Parent + ".zip"));
        return paths.ToArray();
    }

    /// <summary>
    /// The romset named like the zip when the engine supports it and its chips are all there;
    /// otherwise a supported clone whose chips the (merged) zip holds, e.g. kof98.zip -> kof98h.
    /// Returns the raw detail for the log and the coded failure for the plain text (#328).
    /// </summary>
    static (MameGame?, string?, ConverterException?) PickGame(string name, string selectedZip, string? set)
    {
        var exact = GameDb.Find(set ?? name);
        if (exact == null)
        {
            string detail = L($"'{name}' zip은 MAME 네오지오 롬셋 이름이 아닙니다. MAME 롬셋 zip만 지원합니다. zip 파일 이름을 바꾸지 마세요.",
                $"'{name}' is not a MAME Neo Geo romset name. Only MAME romset zips are supported; keep the zip's original file name.");
            return (null, detail, new ConverterException(FailureKind.NotRomset, detail));
        }
        ConverterException? failure = null;
        string? problem = null;
        foreach (var g in set != null ? new[] { exact } : new[] { exact }.Concat(GameDb.ClonesOf(exact.Name)))
        {
            string? why = GameDb.Unsupported(g);
            if (why != null)
            {
                if (failure == null)
                {
                    problem = $"{exact.Title}: {why}";
                    failure = new ConverterException(FailureKind.Unsupported, problem) { Set = exact.Name };
                }
                continue;
            }
            RomSet zips;
            try { zips = new RomSet(ZipsFor(g, selectedZip)); }
            catch (ConverterException e)
            {
                // A zip the archiver cannot open is the failure itself; keep the first verdict.
                if (failure == null) { problem = e.Message; failure = e; }
                continue;
            }
            using var open = zips;
            var (missing, mismatch) = zips.MissingDetail(g);
            if (missing.Count == 0 && mismatch.Count == 0) return (g, null, null);
            if (g == exact || failure == null)
            {
                problem = $"{g.Name}: " + L(mismatch.Count > 0 ? "롬 파일 버전이 다릅니다" : "롬 파일이 빠졌습니다",
                                                  mismatch.Count > 0 ? "ROM files are a different version" : "ROM files are missing")
                          + $" ({string.Join(", ", mismatch.Concat(missing).Take(4))}{(mismatch.Count + missing.Count > 4 ? " ..." : "")})";
                failure = new ConverterException(mismatch.Count > 0 ? FailureKind.CrcMismatch : FailureKind.Missing, problem)
                {
                    Set = g.Name,
                    Parent = ParentHint(exact, g, mismatch.Concat(missing)),
                    Mismatch = mismatch,
                    Chips = missing,
                };
            }
        }
        return (null, problem, failure);
    }

    /// <summary>The parent romset a reader should also drop: only when a chip the game needs is a
    /// load op of that parent (a clone's split set). Mirrors site/vendor/conv/job.js (#339).</summary>
    static string? ParentHint(MameGame exact, MameGame g, IEnumerable<string> names)
    {
        if (g.Parent == null) return null;
        var parent = GameDb.Find(g.Parent);
        if (parent == null) return null;
        var wanted = new HashSet<string>(names, StringComparer.Ordinal);
        return parent.Regions.SelectMany(r => r.Ops)
            .Any(o => o.Kind == "load" && wanted.Contains(o.File)) ? parent.Name : null;
    }

    /// <summary>
    /// Stable per-game unique id so each game installs as its own title.
    /// Range 0xC0000-0xCFFFF is unused by retail titles and common homebrew.
    /// </summary>
    public uint UniqueId => 0xC0000u | (Crc32(Encoding.ASCII.GetBytes(RomName)) & 0xFFFF);

    public string TitleId => $"00040000{UniqueId << 8:X8}";

    static uint Crc32(byte[] data)
    {
        uint crc = 0xFFFFFFFF;
        foreach (byte b in data)
        {
            crc ^= b;
            for (int i = 0; i < 8; i++) crc = (crc >> 1) ^ (0xEDB88320u & (uint)-(int)(crc & 1));
        }
        return ~crc;
    }
}

/// <summary>Turns a Neo Geo romset into an installable CIA wrapping the neo3ds engine.</summary>
public sealed class CiaBuilder
{
    readonly Action<string> log;
    readonly string toolsDir = Path.Combine(AppContext.BaseDirectory, "tools");

    static readonly string Makerom = OperatingSystem.IsWindows() ? "makerom.exe" : "makerom";
    static readonly string Bannertool = OperatingSystem.IsWindows() ? "bannertool.exe" : "bannertool";
    readonly Dictionary<string, string> toolPaths = new(StringComparer.Ordinal);

    static string? ToolRid => RuntimeInformation.OSArchitecture switch
    {
        Architecture.X64 when RuntimeInformation.IsOSPlatform(OSPlatform.Windows) => "win-x64",
        Architecture.X64 when RuntimeInformation.IsOSPlatform(OSPlatform.Linux) => "linux-x64",
        Architecture.Arm64 when RuntimeInformation.IsOSPlatform(OSPlatform.OSX) => "osx-arm64",
        _ => null,
    };

    public CiaBuilder(Action<string> log) => this.log = log;

    /// <summary>Opens the game zip only to fail early on a broken one; the tag says which
    /// plain sentence the reader gets — a damaged archive or an unreadable file (#328).</summary>
    static void OpenZip(string path) => ConverterException.OpenZip(path).Dispose();

    public string Build(CiaJob job)
    {
        // The same order the web converter reports in (#328/#329): what the user dropped, then
        // the BIOS, then our own installation. A broken zip is tagged where it is opened.
        OpenZip(job.RomZip);
        if (job.Game == null) throw Unconvertible(job);
        if (job.BiosZip == null) throw MissingBios();
        CheckTools(Makerom, Bannertool, "engine.elf", "neo3ds.rsf");

        string work = Path.Combine(Path.GetTempPath(), "neo3ds", $"{job.RomName}-{Environment.ProcessId}");
        if (Directory.Exists(work)) Directory.Delete(work, true);
        Directory.CreateDirectory(work);
        try
        {
            log(L($"[1/4] RomFS 준비 ({job.RomName})", $"[1/4] Preparing RomFS ({job.RomName})"));
            string romfs = PrepareRomFs(job, work);

            log(L("[2/4] 아이콘/배너 생성", "[2/4] Making icon and banner"));
            var (icon, banner) = MakeArt(work, job.Title, job.Title + " (neo3ds)", job.Publisher, job.IconImage, job.BannerImage);

            log(L($"[3/4] CIA 생성 (Title ID {job.TitleId})", $"[3/4] Building CIA (Title ID {job.TitleId})"));
            job.OutputDir = Path.GetFullPath(job.OutputDir);
            Directory.CreateDirectory(job.OutputDir);
            string cia = Path.Combine(job.OutputDir, (job.OutputName ?? job.RomName) + ".cia");
            string product = ("NEO3DS-" + job.RomName.ToUpperInvariant());
            if (product.Length > 16) product = product[..16];
            MakeCia(cia, product, job.UniqueId, icon, banner, romfs, work);

            log(L($"[4/4] 완료: {cia} ({new FileInfo(cia).Length / 1048576.0:F1} MB)", $"[4/4] Done: {cia} ({new FileInfo(cia).Length / 1048576.0:F1} MB)"));
            return cia;
        }
        finally
        {
            // Dev aid: NEO3DS_KEEP leaves the prepared romfs in %TEMP%\neo3ds for inspection.
            if (Environment.GetEnvironmentVariable("NEO3DS_KEEP") == null)
                try { Directory.Delete(work, true); } catch { /* temp cleanup is best effort */ }
        }
    }

    string ToolPath(string tool)
    {
        if (ToolRid is string rid)
        {
            string path = Path.Combine(toolsDir, rid, tool);
            if (File.Exists(path)) return path;
        }
        return Path.Combine(toolsDir, tool);
    }

    void CheckTools(params string[] tools)
    {
        foreach (var tool in tools)
        {
            string path = ToolPath(tool);
            if (!File.Exists(path))
                throw new ConverterException(FailureKind.Wasm,
                    L($"{path} 파일이 없습니다. 변환기 폴더를 통째로 옮기지 않았는지 확인하세요.", $"{path} is missing. Keep the converter folder together when moving it."));
        }
    }

    (string icon, string banner) MakeArt(string work, string title, string longTitle, string publisher, string? iconImage, string? bannerImage)
    {
        string icon = Path.Combine(work, "icon.icn");
        string banner = Path.Combine(work, "banner.bnr");
        File.WriteAllBytes(Path.Combine(work, "icon.png"), Art.Icon(title, iconImage));
        File.WriteAllBytes(Path.Combine(work, "banner.png"), Art.Banner(title, bannerImage));
        Art.SaveSilentWav(Path.Combine(work, "banner.wav"));
        Run(Bannertool, $"makebanner -i \"{Path.Combine(work, "banner.png")}\" -a \"{Path.Combine(work, "banner.wav")}\" -o \"{banner}\"", work);
        Run(Bannertool, $"makesmdh -s \"{Smdh(title, 64)}\" -l \"{Smdh(longTitle, 128)}\" " +
                              $"-p \"{Smdh(publisher, 64)}\" -i \"{Path.Combine(work, "icon.png")}\" -o \"{icon}\"", work);
        return (icon, banner);
    }

    void MakeCia(string cia, string product, uint uniqueId, string icon, string banner, string romfs, string work)
    {
        foreach (var format in Environment.GetEnvironmentVariable("NEO3DS_CXI") != null ? new[] { "cia", "cxi" } : new[] { "cia" })
            Run(Makerom, // the CXI is a dev aid: it boots directly in Azahar without installing
                $"-f {format} -o \"{Path.ChangeExtension(cia, "." + format)}\" -target t -exefslogo " +
                $"-rsf \"{ToolPath("neo3ds.rsf")}\" -elf \"{ToolPath("engine.elf")}\" " +
                $"-icon \"{icon}\" -banner \"{banner}\" " +
                $"-DAPP_TITLE=neo3ds -DAPP_PRODUCT_CODE={product} -DAPP_UNIQUE_ID=0x{uniqueId:X5} " +
                $"-DAPP_ROMFS=\"{romfs}\"", work);
    }

    /// <summary>A game file for the launcher: the files a CIA's romfs/game holds, plus the zip's name
    /// (romset.txt, from which the engine gets the CIA's title ID), behind a table of contents.
    /// Layout read by the engine's loader.c: "NEO3DSPK", version, count, {name[24], offset, size}.</summary>
    public string BuildPack(CiaJob job)
    {
        OpenZip(job.RomZip);
        if (job.Game == null) throw Unconvertible(job);
        if (job.BiosZip == null) throw MissingBios();
        string work = Path.Combine(Path.GetTempPath(), "neo3ds", $"{job.RomName}-{Environment.ProcessId}");
        if (Directory.Exists(work)) Directory.Delete(work, true);
        Directory.CreateDirectory(work);
        try
        {
            log(L($"[1/2] 게임 파일 준비 ({job.RomName})", $"[1/2] Preparing the game files ({job.RomName})"));
            string game = Path.Combine(PrepareRomFs(job, work), "game");
            File.WriteAllText(Path.Combine(game, "romset.txt"), job.RomName, new UTF8Encoding(false));

            job.OutputDir = Path.GetFullPath(job.OutputDir);
            Directory.CreateDirectory(job.OutputDir);
            string pack = Path.Combine(job.OutputDir, (job.OutputName ?? job.RomName) + ".neo3ds");
            log(L($"[2/2] {Path.GetFileName(pack)} 만들기", $"[2/2] Writing {Path.GetFileName(pack)}"));
            var files = Directory.GetFiles(game).OrderBy(f => f, StringComparer.Ordinal).ToArray();
            using (var w = new BinaryWriter(File.Create(pack)))
            {
                w.Write(Encoding.ASCII.GetBytes("NEO3DSPK"));
                w.Write(1u);
                w.Write((uint)files.Length);
                long offset = 16 + files.Length * 32L;
                foreach (var f in files)
                {
                    var name = Encoding.ASCII.GetBytes(Path.GetFileName(f));
                    if (name.Length > 23) throw new ConverterException(FailureKind.GameDb, $"{Path.GetFileName(f)}: name too long");
                    w.Write(name);
                    w.Write(new byte[24 - name.Length]);
                    long size = new FileInfo(f).Length;
                    w.Write((uint)offset);
                    w.Write((uint)size);
                    offset += size;
                }
                foreach (var f in files)
                    using (var src = File.OpenRead(f)) src.CopyTo(w.BaseStream);
            }
            log(L($"완료: {pack} ({new FileInfo(pack).Length / 1048576.0:F1} MB)", $"Done: {pack} ({new FileInfo(pack).Length / 1048576.0:F1} MB)"));
            return pack;
        }
        finally
        {
            if (Environment.GetEnvironmentVariable("NEO3DS_KEEP") == null)
                try { Directory.Delete(work, true); } catch { /* temp cleanup is best effort */ }
        }
    }

    /// <summary>Unique ID of the launcher, outside the games' 0xC0000-0xCFFFF.</summary>
    public const uint LauncherUniqueId = 0xBFF00;

    /// <summary>The launcher: the engine with no game in its romfs, so it shows the list of
    /// .neo3ds files on the SD card. Installed once.</summary>
    public string BuildLauncher(string outDir)
    {
        CheckTools(Makerom, Bannertool, "engine.elf", "neo3ds.rsf");
        string work = Path.Combine(Path.GetTempPath(), "neo3ds", $"launcher-{Environment.ProcessId}");
        if (Directory.Exists(work)) Directory.Delete(work, true);
        string romfs = Path.Combine(work, "romfs");
        Directory.CreateDirectory(romfs);
        try
        {
            log(L("[1/2] 아이콘/배너 생성", "[1/2] Making icon and banner"));
            File.WriteAllText(Path.Combine(romfs, "launcher.txt"),
                $"neo3ds launcher {typeof(CiaBuilder).Assembly.GetName().Version!.ToString(3)}\n", new UTF8Encoding(false));
            var (icon, banner) = MakeArt(work, "neo3ds", "neo3ds - Neo Geo games on the SD card", "neo3ds", null, null);
            outDir = Path.GetFullPath(outDir);
            Directory.CreateDirectory(outDir);
            string cia = Path.Combine(outDir, "neo3ds-launcher.cia");
            log(L($"[2/2] 런처 CIA 생성 (Title ID 00040000{LauncherUniqueId << 8:X8})", $"[2/2] Building the launcher CIA (Title ID 00040000{LauncherUniqueId << 8:X8})"));
            MakeCia(cia, "NEO3DS-LAUNCHER", LauncherUniqueId, icon, banner, romfs, work);
            log(L($"완료: {cia}", $"Done: {cia}"));
            return cia;
        }
        finally
        {
            if (Environment.GetEnvironmentVariable("NEO3DS_KEEP") == null)
                try { Directory.Delete(work, true); } catch { /* temp cleanup is best effort */ }
        }
    }

    /// <summary>The picker's verdict, unchanged so its catalog names survive (#328).</summary>
    static ConverterException Unconvertible(CiaJob job) => job.Failure
        ?? new ConverterException(FailureKind.Unsupported, job.Problem ?? L("지원하지 않는 게임입니다.", "This game is not supported."));

    static ConverterException MissingBios() => new(FailureKind.Bios,
        L("neogeo.zip(바이오스)을 찾지 못했습니다. 롬 zip과 같은 폴더에 넣어 주세요.", "neogeo.zip (BIOS) not found. Put it in the same folder as the game zip."));

    string PrepareRomFs(CiaJob job, string work)
    {
        var def = job.Game ?? throw Unconvertible(job);
        if (def.Name != job.RomName) log(L($"  롬셋: {def.Name} ({def.Desc})", $"  Romset: {def.Name} ({def.Desc})"));

        string romfs = Path.Combine(work, "romfs");
        using var rom = new RomSet(CiaJob.ZipsFor(def, job.RomZip));
        var stats = RomPack.Write(def, rom, job.BiosZip!, Path.Combine(romfs, "game"), log, job.StartMvs, job.Region);
        // shown at the top of the bottom screen (the 3DS font has ASCII only)
        File.WriteAllText(Path.Combine(romfs, "game", "title.txt"), job.Title, new System.Text.UTF8Encoding(false));
        // shown next to the neo3ds logo, so testers can tell which converter built a CIA
        File.WriteAllText(Path.Combine(romfs, "game", "version.txt"),
            typeof(CiaBuilder).Assembly.GetName().Version!.ToString(3), new System.Text.UTF8Encoding(false));
        log(L($"  타일 {stats.Tiles:N0}개, 그래픽 {stats.SpriteRaw / 1048576.0:F1}MB → {stats.SpritePacked / 1048576.0:F1}MB, " +
              $"3DS 메모리 사용 약 {stats.TotalBytes / 1048576.0:F1}MB",
              $"  {stats.Tiles:N0} tiles, graphics {stats.SpriteRaw / 1048576.0:F1}MB → {stats.SpritePacked / 1048576.0:F1}MB, " +
              $"about {stats.TotalBytes / 1048576.0:F1}MB of 3DS memory"));
        // engine: 58MB heap, of which the sprite cache takes 8MB and the emulator itself ~2MB
        if (stats.TotalBytes > 48L << 20)
            log(L("  ⚠ 메모리가 빠듯합니다. Old 3DS에서는 로딩 중 메모리 부족으로 실패할 수 있습니다.", "  ⚠ Memory is tight. On an Old 3DS loading may fail for lack of memory."));
        File.WriteAllText(Path.Combine(romfs, "meta.txt"),
            $"title: {job.Title}\nrom: {job.RomName}\nset: {def.Name}\ntitle id: {job.TitleId}\n" +
            $"converter: {typeof(CiaBuilder).Assembly.GetName().Version}\n");
        return romfs;
    }

    static string Smdh(string s, int max)
    {
        s = s.Replace("\"", "'");
        return s.Length > max ? s[..max] : s;
    }

    /// <summary>The path to execute for a bundled tool, cached for this build. A staged copy lives in
    /// the build's temp folder, so the cache is revalidated when that folder is gone.</summary>
    string ExecutablePath(string exe, string work)
    {
        string tool = ToolPath(exe);
        lock (toolPaths)
        {
            if (toolPaths.TryGetValue(tool, out var cached) && File.Exists(cached)) return cached;
            return toolPaths[tool] = ToolExec.Prepare(tool, Path.Combine(work, "tools"));
        }
    }

    /// <summary>Runs a bundled tool. <paramref name="work"/> is the build's temp folder: a copy of the
    /// tool is staged there when its own folder cannot be made executable (read-only media).</summary>
    void Run(string exe, string args, string work)
    {
        string path = ExecutablePath(exe, work);
        var psi = new ProcessStartInfo(path, args)
        {
            RedirectStandardOutput = true,
            RedirectStandardError = true,
            UseShellExecute = false,
            CreateNoWindow = true,
            WorkingDirectory = toolsDir,
        };
        using var p = Process.Start(psi)!;
        var stdout = p.StandardOutput.ReadToEndAsync();
        string stderr = p.StandardError.ReadToEnd();
        p.WaitForExit();
        string output = (stdout.Result + stderr).Trim();
        if (p.ExitCode != 0)
            throw new ConverterException(FailureKind.Wasm,
                L($"{exe} 실패 (코드 {p.ExitCode}):\n{output}", $"{exe} failed (code {p.ExitCode}):\n{output}"));
    }
}
