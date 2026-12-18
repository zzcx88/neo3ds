// Loads a game prepared by the neo3ds converter into memory.rom: from romfs:/game/ in a game's own
// CIA, or from one <romset>.neo3ds file picked in the launcher (the same files with a table of
// contents in front, see loader_open_pack).
//
// Layout (all files written by the PC converter):
//   p.bin     68k program, as dumped (16-bit words already little-endian)
//   s.bin     game fix layer          sfix.bin  MVS board fix layer
//   m1.bin    Z80 program             v.bin     ADPCM-A samples (vb.bin: ADPCM-B if separate)
//   bios_aes.bin / bios_mvs.bin  home / arcade 68k BIOS (either may be missing)
//   biosmode.bin  one byte: start on the MVS BIOS     lo.bin    000-lo.lo zoom table
//   c.idx     sprite block index      c.pak     compressed sprite blocks
//   sma.bin   SMA carts: bank switching and random number addresses
//   fixbank.bin  one byte: fix layer bank type for fix ROMs past 128KB
//   pvc.bin   present on PVC carts (cart RAM + bank switching at 0x2fe000)
//   title.txt / version.txt  shown on the bottom screen    romset.txt  .neo3ds only: the zip's name
#include <3ds.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>

#include "loader.h"
#include "emu.h"
#include "memory.h"
#include "video.h"

#define GAME_DIR "romfs:/game/"

void convert_all_char(Uint8 *Ptr, int Taille, Uint8 *usage_ptr);

static char error[256];
static ROM_REGION bios_aes, bios_mvs, board_sfix;
static int bios_default_mvs;
static bool loaded; /* game vectors saved: switching BIOS may now rewrite the vector table */

const char *loader_error(void) { return error; }

static void fail(const char *fmt, const char *arg) { snprintf(error, sizeof error, fmt, arg); }

/* .neo3ds: "NEO3DSPK", version, entry count, then {name, offset, size} entries and the data */
#define PACK_MAGIC "NEO3DSPK"
enum { PACK_VERSION = 1, PACK_MAX_ENTRIES = 64 };
typedef struct {
	char name[24];
	Uint32 offset, size;
} PackEntry;
static FILE *pack;
static PackEntry pack_entries[PACK_MAX_ENTRIES];
static Uint32 pack_count;

bool loader_open_pack(const char *path) {
	struct {
		char magic[8];
		Uint32 version, count;
	} h;
	if (pack) fclose(pack);
	pack = NULL;
	struct stat st;
	if (stat(path, &st)) {
		fail("can't open %s", path);
		return false;
	}
	/* Also for files copied to the SD card: a damaged one gets a message, not a crash. */
	const char *wrong = loader_check_pack(path, st.st_size);
	if (wrong) {
		fail("%s", wrong);
		return false;
	}
	if (!(pack = fopen(path, "rb"))) {
		fail("can't open %s", path);
		return false;
	}
	if (fread(&h, sizeof h, 1, pack) != 1 || memcmp(h.magic, PACK_MAGIC, 8) || h.count > PACK_MAX_ENTRIES ||
	    fread(pack_entries, sizeof pack_entries[0], h.count, pack) != h.count) {
		fail("%s is not a neo3ds game file", path);
		fclose(pack);
		pack = NULL;
		return false;
	}
	if (h.version != PACK_VERSION) {
		fail("%s was made by another converter version: convert it again", path);
		fclose(pack);
		pack = NULL;
		return false;
	}
	pack_count = h.count;
	for (Uint32 i = 0; i < pack_count; i++) pack_entries[i].name[sizeof pack_entries[i].name - 1] = 0;
	return true;
}

bool loader_peek_pack(const char *path, const char *name, char *out, size_t size) {
	struct {
		char magic[8];
		Uint32 version, count;
	} h;
	PackEntry e;
	bool found = false;
	FILE *f = fopen(path, "rb");
	if (!f) return false;
	if (fread(&h, sizeof h, 1, f) == 1 && !memcmp(h.magic, PACK_MAGIC, 8) && h.count <= PACK_MAX_ENTRIES)
		for (Uint32 i = 0; i < h.count && fread(&e, sizeof e, 1, f) == 1; i++) {
			e.name[sizeof e.name - 1] = 0;
			if (strcmp(e.name, name)) continue;
			Uint32 n = e.size < size - 1 ? e.size : size - 1;
			if (fseek(f, e.offset, SEEK_SET) == 0) {
				n = fread(out, 1, n, f);
				out[n] = 0;
				found = true;
			}
			break;
		}
	fclose(f);
	return found;
}

const char *loader_check_pack(const char *path, u64 length) {
	static const char *const required[] = {"p.bin", "s.bin", "m1.bin", "v.bin", "lo.bin", "c.idx", "c.pak"};
	static const char *const not_game = "This is not a neo3ds game file.";
	static PackEntry e[PACK_MAX_ENTRIES];
	struct {
		char magic[8];
		Uint32 version, count;
	} h;
	struct {
		char magic[4];
		Uint32 version, nb_tiles, block_size, nb_blocks;
	} s;
	struct stat st;
	if (stat(path, &st) || (u64)st.st_size != length) return "The saved file has the wrong size.";
	FILE *f = fopen(path, "rb");
	if (!f) return not_game;
	const char *wrong = not_game;
	if (fread(&h, sizeof h, 1, f) != 1 || memcmp(h.magic, PACK_MAGIC, 8)) goto done;
	if (h.version != PACK_VERSION) {
		wrong = "Made by another converter version: convert it again.";
		goto done;
	}
	if (h.count < 1 || h.count > PACK_MAX_ENTRIES || fread(e, sizeof e[0], h.count, f) != h.count) goto done;

	const u64 data_start = sizeof h + (u64)h.count * sizeof e[0];
	const PackEntry *idx = NULL, *pak = NULL;
	unsigned found = 0, bios = 0;
	enum { VECTORS = 0x80 }; /* copied from the program and the BIOS when a game loads */
	for (Uint32 i = 0; i < h.count; i++) {
		if (!memchr(e[i].name, 0, sizeof e[i].name)) goto done;
		const u64 start = e[i].offset, end = start + e[i].size;
		if (start < data_start || end > length) goto done;
		for (Uint32 j = 0; j < i; j++) {
			if (!strcmp(e[i].name, e[j].name)) goto done;
			if (e[i].size && e[j].size && start < (u64)e[j].offset + e[j].size && e[j].offset < end) goto done;
		}
		for (size_t r = 0; r < sizeof required / sizeof required[0]; r++)
			if (!strcmp(e[i].name, required[r]) && e[i].size) found++;
		if (!strcmp(e[i].name, "p.bin") && e[i].size < VECTORS) goto done;
		if (!strcmp(e[i].name, "bios_aes.bin") || !strcmp(e[i].name, "bios_mvs.bin")) {
			if (e[i].size < VECTORS) goto done;
			bios++;
		}
		/* loader_load converts the board fix ROM as 0x20000 bytes, and s.bin a 32-byte tile at a time. */
		if (!strcmp(e[i].name, "sfix.bin") && e[i].size != 0x20000) goto done;
		if (!strcmp(e[i].name, "s.bin") && (e[i].size & 31)) goto done;
		if (!strcmp(e[i].name, "c.idx")) idx = &e[i];
		if (!strcmp(e[i].name, "c.pak")) pak = &e[i];
	}
	if (found != sizeof required / sizeof required[0] || !bios) goto done;

	/* The sprite index, as load_sprites reads it: header, block offsets, usage. */
	if (idx->size < sizeof s || fseek(f, idx->offset, SEEK_SET) || fread(&s, sizeof s, 1, f) != 1) goto done;
	if (memcmp(s.magic, "NEOC", 4) || (s.version != SPR_CODEC_LZ4 && s.version != SPR_CODEC_ZSTD)) goto done;
	if (s.block_size < 128 || s.block_size > 0x100000 || !s.nb_blocks) goto done; /* blocks hold whole tiles */
	if (sizeof s + ((u64)s.nb_blocks + 1) * 4 + (u64)(s.nb_tiles >> 4) * 4 > idx->size) goto done;
	const Uint32 tiles_per_block = s.block_size >> 7;
	if (((u64)s.nb_tiles + tiles_per_block - 1) / tiles_per_block > s.nb_blocks) goto done; /* a tile with no block */
	/* Every block lies inside c.pak, in order. */
	if (fseek(f, idx->offset + sizeof s, SEEK_SET)) goto done;
	Uint32 previous = 0;
	for (Uint32 left = s.nb_blocks + 1; left;) {
		Uint32 offsets[256];
		const Uint32 n = left < 256 ? left : 256;
		if (fread(offsets, sizeof offsets[0], n, f) != n) goto done;
		for (Uint32 i = 0; i < n; i++) {
			if (offsets[i] < previous || offsets[i] > pak->size) goto done;
			previous = offsets[i];
		}
		left -= n;
	}
	wrong = NULL;
done:
	fclose(f);
	return wrong;
}

bool loader_standalone(void) {
	FILE *f = fopen(GAME_DIR "p.bin", "rb");
	if (f) fclose(f);
	return f != NULL;
}

/* Positions a stream at one of the game's files: the pack (left open) or a romfs file. */
static FILE *open_member(const char *name, Uint32 *size) {
	if (pack) {
		for (Uint32 i = 0; i < pack_count; i++)
			if (!strcmp(pack_entries[i].name, name)) {
				*size = pack_entries[i].size;
				return fseek(pack, pack_entries[i].offset, SEEK_SET) == 0 ? pack : NULL;
			}
		return NULL;
	}
	char path[64];
	snprintf(path, sizeof path, GAME_DIR "%s", name);
	FILE *f = fopen(path, "rb");
	if (!f) return NULL;
	fseek(f, 0, SEEK_END);
	*size = ftell(f);
	fseek(f, 0, SEEK_SET);
	return f;
}

static void close_member(FILE *f) {
	if (f != pack) fclose(f);
}

// Reads a whole file. Large reads are chunked so the progress callback can redraw.
static Uint8 *read_file(const char *name, Uint32 *size_out, bool required, LoaderProgress progress) {
	Uint32 size = 0;
	FILE *f = open_member(name, &size);
	if (!f) {
		if (required) fail("missing %s", name);
		if (size_out) *size_out = 0;
		return NULL;
	}
	/* An empty member is a damaged file: read as absent, never from an uninitialized buffer. */
	if (!size) {
		close_member(f);
		if (required) fail("empty %s", name);
		if (size_out) *size_out = 0;
		return NULL;
	}
	Uint8 *buf = malloc(size);
	if (!buf) {
		close_member(f);
		fail("out of memory loading %s", name);
		return NULL;
	}
	const Uint32 chunk = 1 << 20;
	for (Uint32 done = 0; done < size; done += chunk) {
		Uint32 n = size - done < chunk ? size - done : chunk;
		if (fread(buf + done, 1, n, f) != n) {
			close_member(f);
			free(buf);
			fail("read error in %s", name);
			return NULL;
		}
		if (progress) progress(name, done + n, size);
	}
	close_member(f);
	if (size_out) *size_out = size;
	return buf;
}

typedef struct {
	char magic[4];
	Uint32 version;
	Uint32 nb_tiles;
	Uint32 block_size;
	Uint32 nb_blocks;
} SpriteIndexHeader;

static bool load_sprites(LoaderProgress progress, Uint32 cache_bytes) {
	Uint32 idx_size, pak_size;
	Uint8 *idx = read_file("c.idx", &idx_size, true, NULL);
	if (!idx) return false;
	SpriteIndexHeader *h = (SpriteIndexHeader *)idx;
	/* version = sprite codec: 1 LZ4, 2 zstd */
	if (memcmp(h->magic, "NEOC", 4) || (h->version != SPR_CODEC_LZ4 && h->version != SPR_CODEC_ZSTD)) {
		fail("bad sprite index%s", "");
		return false;
	}
	Uint32 *offsets = (Uint32 *)(idx + sizeof *h);
	Uint32 *usage = offsets + h->nb_blocks + 1;

	Uint8 *pak = read_file("c.pak", &pak_size, true, progress);
	if (!pak) return false;

	memory.nb_of_tiles = h->nb_tiles;
	memory.rom.tiles.p = NULL;
	memory.rom.tiles.size = h->nb_tiles << 7;
	memory.rom.spr_usage.p = (Uint8 *)usage;
	memory.rom.spr_usage.size = (h->nb_tiles >> 4) * sizeof(Uint32);

	if (!init_sprite_cache(cache_bytes, h->block_size, h->version, pak, offsets, h->nb_blocks)) {
		fail("out of memory for sprite cache%s", "");
		return false;
	}
	return true;
}

// sma.bin (SMA carts only): bank select address, the 6 source bits of the bank number
// (most significant first), two random number addresses and the 64 bank offsets.
typedef struct {
	char magic[4];
	Uint32 bank_addr;
	Uint8 bits[6];
	Uint16 pad;
	Uint32 rng_addr[2];
	Sint32 offsets[64];
} SmaConfig;

static void load_sma(void) {
	static Uint8 unscramble[7];
	static int offsets[64];
	Uint32 size;
	SmaConfig *c = (SmaConfig *)read_file("sma.bin", &size, false, NULL);
	memory.bksw_unscramble = NULL;
	memory.bksw_offset = NULL;
	memory.sma_rng_addr = 0;
	if (!c) return;
	if (size == sizeof *c && !memcmp(c->magic, "NSMA", 4)) {
		/* gngeo's form: [0] = low byte of the select address, [1..6] = source of bank bits 0..5 */
		unscramble[0] = c->bank_addr & 0xff;
		for (int i = 0; i < 6; i++) unscramble[1 + i] = c->bits[5 - i];
		memcpy(offsets, c->offsets, sizeof offsets);
		memory.bksw_unscramble = unscramble;
		memory.bksw_offset = offsets;
		if (c->rng_addr[0]) memory.sma_rng_addr = (c->rng_addr[0] & 0xff) | (c->rng_addr[1] & 0xff) << 8;
	}
	free(c);
}

bool loader_load(LoaderProgress progress, Uint32 sprite_cache_bytes) {
	GAME_ROMS *r = &memory.rom;
	memset(r, 0, sizeof *r);

	if (!(r->cpu_m68k.p = read_file("p.bin", &r->cpu_m68k.size, true, progress))) return false;
	if (!(r->game_sfix.p = read_file("s.bin", &r->game_sfix.size, true, progress))) return false;
	if (r->game_sfix.size & 31) { /* convert_all_char works on 32-byte tiles */
		fail("bad %s size", "s.bin");
		return false;
	}
	if (!(r->cpu_z80.p = read_file("m1.bin", &r->cpu_z80.size, true, progress))) return false;
	if (!(r->adpcma.p = read_file("v.bin", &r->adpcma.size, true, progress))) return false;
	r->adpcmb.p = read_file("vb.bin", &r->adpcmb.size, false, progress);
	if (!r->adpcmb.p) r->adpcmb = r->adpcma;
	bios_aes.p = read_file("bios_aes.bin", &bios_aes.size, false, progress);
	bios_mvs.p = read_file("bios_mvs.bin", &bios_mvs.size, false, progress);
	board_sfix.p = read_file("sfix.bin", &board_sfix.size, false, progress); /* the MVS board's fix ROM */
	if (board_sfix.p && board_sfix.size != 0x20000) { /* converted as a fixed 0x20000-byte ROM below */
		fail("bad %s size", "sfix.bin");
		return false;
	}
	if (!bios_aes.p && !bios_mvs.p) {
		fail("missing %s", "bios_aes.bin / bios_mvs.bin");
		return false;
	}
	{
		Uint8 *m = read_file("biosmode.bin", NULL, false, NULL);
		bios_default_mvs = m ? m[0] : 0;
		free(m);
	}
	loader_use_bios(bios_default_mvs);
	if (!(memory.ng_lo = read_file("lo.bin", NULL, true, progress))) return false;
	if (!load_sprites(progress, sprite_cache_bytes)) return false;
	load_sma();
	{ /* fixbank.bin: how a fix ROM past 128KB is banked (1 Garou type, 2 KOF2000 type) */
		extern int neogeo_fix_bank_type;
		Uint8 *t = read_file("fixbank.bin", NULL, false, NULL);
		neogeo_fix_bank_type = t ? t[0] : 0;
		free(t);
	}
	{ /* pvc.bin (its presence is what counts): PVC cart, see pvc_write in memory.c */
		extern Uint16 pvc_ram[0x1000];
		Uint8 *t = read_file("pvc.bin", NULL, false, NULL);
		memory.pvc = t != NULL;
		memset(pvc_ram, 0, sizeof pvc_ram);
		free(t);
	}

	// Same post-load steps as gngeo's dr_load_game/dr_load_bios.
	r->gfix_usage.size = r->game_sfix.size >> 5;
	if (!(r->gfix_usage.p = malloc(r->gfix_usage.size))) {
		fail("out of memory for fix layer%s", "");
		return false;
	}
	memory.fix_game_usage = r->gfix_usage.p;
	if (board_sfix.p) convert_all_char(board_sfix.p, 0x20000, memory.fix_board_usage);
	convert_all_char(r->game_sfix.p, r->game_sfix.size, memory.fix_game_usage);

	memcpy(memory.game_vector, r->cpu_m68k.p, 0x80);
	memcpy(r->cpu_m68k.p, r->bios_m68k.p, 0x80);
	loaded = true;
	return true;
}

bool loader_read_text(const char *name, char *out, size_t size) {
	Uint32 n = 0;
	FILE *f = open_member(name, &n);
	if (!f) return false;
	if (n > size - 1) n = size - 1;
	n = fread(out, 1, n, f);
	out[n] = 0;
	close_member(f);
	return true;
}

/* The title ID the game's own CIA has (CiaBuilder.UniqueId): 0xC0000 | low 16 bits of the CRC-32
 * of the zip's name. In the launcher this keeps a game's keys, backup RAM and save states shared
 * with its CIA. */
u64 loader_game_id(void) {
	char name[64];
	if (!pack || !loader_read_text("romset.txt", name, sizeof name)) {
		u64 id = 0;
		APT_GetProgramID(&id);
		return id;
	}
	u32 crc = 0xFFFFFFFF;
	for (const char *c = name; *c; c++) {
		crc ^= (u8)*c;
		for (int i = 0; i < 8; i++) crc = (crc >> 1) ^ (0xEDB88320u & -(crc & 1));
	}
	crc = ~crc;
	return 0x0004000000000000ull | (u64)((0xC0000u | (crc & 0xFFFF)) << 8);
}

bool loader_has_bios(int mvs) { return mvs ? bios_mvs.p != NULL : bios_aes.p != NULL; }

int loader_default_bios(void) { return bios_default_mvs; }

// Switches the 68k BIOS and with it the board: an AES console has no fix ROM of its own (the
// cart's S ROM is always used) and reports itself as AES in REG_STATUS_B. Takes effect at the
// next reset; falls back to the other BIOS when this one was not packed.
void loader_use_bios(int mvs) {
	GAME_ROMS *r = &memory.rom;
	if (!loader_has_bios(mvs)) mvs = !mvs;
	r->bios_m68k = mvs ? bios_mvs : bios_aes;
	if (mvs && board_sfix.p) r->bios_sfix = board_sfix;
	else r->bios_sfix.p = NULL, r->bios_sfix.size = 0;
	memory.mvs = mvs;
	if (loaded) memcpy(r->cpu_m68k.p, r->bios_m68k.p, 0x80); /* the BIOS vectors, as at power on */
	memory.current_vector = 0;
}

// From gngeo roms.c: reorder 8x8 fix-layer chars into the layout draw_fix_char expects.
void convert_all_char(Uint8 *Ptr, int Taille, Uint8 *usage_ptr) {
	int i, j;
	unsigned char usage;
	Uint8 *Src = malloc(Taille);
	Uint8 *sav_src = Src;
	if (!Src) return;
	memcpy(Src, Ptr, Taille);
#define CONVERT_TILE *Ptr++ = *(Src+16);\
	usage |= *(Src+16);\
	*Ptr++ = *(Src+24);\
	usage |= *(Src+24);\
	*Ptr++ = *(Src);\
	usage |= *(Src);\
	*Ptr++ = *(Src+8);\
	usage |= *(Src+8);\
	Src++;
	for (i = Taille; i > 0; i -= 32) {
		usage = 0;
		for (j = 0; j < 8; j++) {
			CONVERT_TILE
		}
		Src += 24;
		*usage_ptr++ = usage;
	}
	free(sav_src);
#undef CONVERT_TILE
}
