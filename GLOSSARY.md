# neo3ds glossary

Terms for the converter and the 3DS engine. The first group records the stage names from the offline converter GUI plan (#85); all stages are complete. The rest are domain terms that are easy to confuse in conversion and transfer work. Korean in parentheses is the term users see in the Korean UI or the term used by the codebase.

## Language

**P1a** (macOS Avalonia spike):
Go/no-go spike for SkiaSharp coexistence and `.app` packaging on macOS. Done (#87).
_Avoid_: Mac spike, spike

**P1b** (Linux GUI check):
Verify the Linux window and CIA creation. Done; 1.3.0 shipped the Linux and macOS window converter.
_Avoid_: Linux spike

**P2** (Avalonia GUI port):
The whole Avalonia GUI porting stage. Done. It consisted of the three tickets below.
_Avoid_: port

**P2a** (single flow):
Complete one conversion flow: new Desktop project, output folder change, CIA button, and error dialog. Done.
_Avoid_: single-flow ticket

**P2b** (batch, art, launcher):
Batch conversion, art selection, launcher CIA, and launcher pack. Done.
_Avoid_: batch ticket

**P2c** (language, font, polish):
KO/EN switch without restart, Linux font bundle (D7a), and visual polish. Done.
_Avoid_: polish ticket

**Desktop** (`Neo3dsConverter.Desktop`):
Cross-platform Avalonia GUI project. A new implementation written for P2a, not the spike code.
_Avoid_: desktop app, Avalonia app

**Spike**:
Throwaway code written to answer a question. Not merged to `main`; kept on a branch as evidence.
_Avoid_: spike code, prototype

**Romset name** (롬셋 이름):
The name of a game set as defined by MAME. It is the key of the game database and differs from the game title.
_Avoid_: game name, file name

**Zip name** (zip 이름):
The file name of the zip a user selected. It may not match the romset name.
_Avoid_: romset name, game name

**Game title** (게임 제목):
The display name the game database provides. It differs from the romset name.
_Avoid_: game name

**Blocked** (차단):
An uploaded romset is refused before conversion starts: the set is unconvertible, or required files are missing.
_Avoid_: failure, unconvertible

**Failed** (실패):
Conversion started but an error stopped it before completion. Distinct from blocked.
_Avoid_: blocked, error

**Verified on hardware** (실기 확인):
A romset confirmed to run on an Old 3DS. Includes direct checks and user reports.
_Avoid_: verified, tested

**Convertible** (변환 가능):
A romset the game database classifies as a conversion target. Verified romsets are included.
_Avoid_: supported, compatible

**Unconvertible** (변환 불가):
A romset the game database does not classify as a conversion target. An upload that is missing required files is blocked, not unconvertible.
_Avoid_: unsupported, blocked

**Transfer batch** (전송 배치):
The 2–6 files sent to the 3DS with one QR code. A single file uses the existing one-file send. FBI receives CIAs; the launcher receives packs. More than six files, or a set beyond the v12 QR capacity, is rejected without automatic splitting.
_Avoid_: queue, list transfer

**URL list** (URL 목록):
The QR content for a transfer batch: file addresses joined by newlines, 1–6 entries, no trailing newline, all sharing the same scheme, IPv4 address, port, and token. CIAs use short index paths; packs use encoded file-name paths.
_Avoid_: link list, address bundle

**Confirm screen** (확인 화면):
The launcher screen shown after validating a URL list and before saving. It shows file names, sizes, free space, and start/cancel. Skipped for one file when no existing file would be replaced.
_Avoid_: confirmation dialog, validation screen

**Batch conversion** (배치 변환):
Converting several zips in one run. Two or more results go into a batch folder. Distinct from a transfer batch.
_Avoid_: bulk transfer, bare batch

**Batch folder** (배치 폴더):
The `neo3ds-batch-YYYYMMDD-HHMMSS` folder that collects batch-conversion results. Created inside the output folder; a second run in the same second gets `-2`, `-3`, and so on (#404).
_Avoid_: output folder, result folder

**System** (시스템):
The BIOS a game starts on: home (AES) or arcade (MVS). If `neogeo.zip` contains only one, the converter builds that one and warns (#418).
_Avoid_: BIOS mode, region
