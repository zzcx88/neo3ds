// The MVS backup RAM (settings from the service menu, bookkeeping and the games' high scores),
// kept per game in sdmc:/3ds/neo3ds/saves/<title id>.sram like the key config.
//
// Writing to the SD card takes longer than a frame, so while the game runs a copy is written by a
// low-priority thread on the main core, which only gets the core while the main loop waits for
// the vblank. The RAM is compared every few seconds and written only when it changed.
#include <3ds.h>
#include <stdio.h>
#include <string.h>

#include "save.h"
#include "sdfiles.h"
#include "neo/memory.h"

enum { CHECK_FRAMES = 300 };

static Uint8 saved[sizeof memory.sram]; /* what the file holds */
static Uint8 pending[sizeof memory.sram]; /* the copy the thread writes */
static Thread thread;
static LightEvent wake, idle;
static volatile bool quit;
static volatile bool write_ok; /* the thread's last write reached the file */
static int frames;

// Writes through "<path>.tmp" and renames it over the save, like savestate.c: a half-written file
// never replaces a good one, and the target only changes once every byte reached the card.
static bool write_file(const Uint8 *data) {
	char path[64], tmp[68];
	sd_game_file(path, sizeof path, "saves", ".sram");
	snprintf(tmp, sizeof tmp, "%s.tmp", path);
	sd_make_data_dir("saves");
	FILE *f = fopen(tmp, "wb");
	if (!f) return false;
	bool ok = fwrite(data, sizeof memory.sram, 1, f) == 1;
	if (fclose(f) != 0) ok = false; /* not short-circuited: the file is closed either way */
	if (!ok) {
		remove(tmp);
		return false;
	}
	remove(path); /* the old save goes only once the new one is complete */
	return rename(tmp, path) == 0;
}

static void writer(void *arg) {
	(void)arg;
	for (;;) {
		LightEvent_Wait(&wake);
		if (quit) break;
		write_ok = write_file(pending);
		LightEvent_Signal(&idle);
	}
}

// Only the main thread touches saved, so it takes the thread's copy over by itself once the write
// is confirmed. A failed write leaves saved alone, which makes the next check write the RAM again.
static void fold_write(void) {
	if (!write_ok) return;
	memcpy(saved, pending, sizeof saved);
	write_ok = false;
}

void save_load(void) {
	char path[64];
	sd_game_file(path, sizeof path, "saves", ".sram");
	FILE *f = fopen(path, "rb");
	if (f) {
		if (fread(memory.sram, sizeof memory.sram, 1, f) != 1) memset(memory.sram, 0, sizeof memory.sram);
		fclose(f);
	}
	memcpy(saved, memory.sram, sizeof saved);

	LightEvent_Init(&wake, RESET_ONESHOT);
	LightEvent_Init(&idle, RESET_STICKY);
	LightEvent_Signal(&idle);
	s32 prio = 0x30;
	svcGetThreadPriority(&prio, CUR_THREAD_HANDLE);
	thread = threadCreate(writer, NULL, 16 * 1024, prio + 1 > 0x3f ? 0x3f : prio + 1, 0, false);
}

void save_frame(void) {
	if (++frames < CHECK_FRAMES) return;
	frames = 0;
	if (!thread || !LightEvent_TryWait(&idle)) return; /* the last write is still going */
	fold_write();
	if (!memcmp(saved, memory.sram, sizeof saved)) return;
	memcpy(pending, memory.sram, sizeof pending);
	LightEvent_Clear(&idle);
	LightEvent_Signal(&wake);
}

void save_flush(void) {
	if (thread) LightEvent_Wait(&idle);
	fold_write(); /* a finished background write counts before the synchronous one */
	if (!memcmp(saved, memory.sram, sizeof saved)) return;
	if (!write_file(memory.sram)) return; /* saved stays old, so the next check writes again */
	memcpy(saved, memory.sram, sizeof saved);
}

void save_exit(void) {
	save_flush();
	if (!thread) return;
	quit = true;
	LightEvent_Signal(&wake);
	threadJoin(thread, U64_MAX);
	threadFree(thread);
	thread = NULL;
}
