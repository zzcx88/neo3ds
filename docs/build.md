# 빌드 · 테스트 · 릴리스

릴리스 패키징은 OS별 러너에서 수행하고, 일상 개발·검증은 macOS/Linux/Windows에서 가능하다. 단 Azahar 테스트 스크립트(§4)는 Windows 경로(`C:\devkitPro`, Azahar)가 하드코딩되어 있어 Windows에서만 실행한다.

산출물 바이너리는 git에 커밋하지 않는다. `.gitignore` 대상: `engine/*.elf`, `converter/**/bin/`, `converter/**/obj/`, `dist/`, `out/`, `tools/`, `roms/`.

## 1. 엔진 빌드

필요: devkitPro (devkitARM, libctru), `C:\devkitPro` 설치.

```sh
bash scripts/build_engine.sh
```

- 산출물: `engine/engine.elf`
- 추가 make 인자 전달 가능 (`bash scripts/build_engine.sh clean`)
- msys2 bash를 직접 호출한다 (Git Bash에는 make가 없음)

## 2. 변환기 빌드

필요: .NET 10 SDK.

선행 준비:

1. 엔진 빌드 (§1) — csproj가 `engine/engine.elf`를 출력 폴더의 `tools\`에 복사한다
2. 외부 도구 배치 (릴리스에서 받아 둘 것, git 제외):
   - `tools/makerom/makerom.exe` ([makerom](https://github.com/3DSGuy/Project_CTR))
   - `tools/bannertool/windows-x86_64/bannertool.exe` ([bannertool](https://github.com/diasurgical/bannertool))

```sh
dotnet build -c Release converter/Neo3dsConverter
dotnet test converter/Neo3dsConverter.WinForms.Tests -c Release
```

- 산출물: `converter/Neo3dsConverter/bin/Release/net10.0-windows/` — exe + `tools\` (`engine.elf`, `neo3ds.rsf`, `makerom.exe`, `bannertool.exe`)
- WinForms 테스트는 Windows에서만 실행한다 (Linux·macOS는 `net10.0-windows` 실행 불가)
- exe와 `tools\` 폴더는 항상 같이 둔다
- 버전: `converter/Directory.Build.props`의 `<Version>`이 단일 출처 (웹용 `version.js`는 `build_wasm.sh`가 생성, git 제외)

Linux·macOS는 Desktop 프로젝트를 쓴다. 같은 전제에 더해 `tools/linux-x64/`·`tools/osx-arm64/`의 makerom·bannertool이 필요하다 (릴리스 zip에서 받거나 `bash scripts/build_unix_tools.sh`로 빌드).

```sh
dotnet build -c Release converter/Neo3dsConverter.Desktop
dotnet test converter/Neo3dsConverter.Desktop.Tests -c Release
dotnet test converter/Neo3dsConverter.Core.Tests -c Release
```

- 산출물: `converter/Neo3dsConverter.Desktop/bin/Release/net10.0/neo3ds-converter` — 인자 없으면 창, 인자를 주면 명령줄
- 테스트도 같은 전제(`engine/engine.elf` + `tools/`)에서 빌드된다. CI는 3개 OS에서 Core·Desktop 테스트를, Windows에서는 WinForms 테스트도 돌린다.

## 3. CIA 만들기 (수동 확인)

```sh
Neo3dsConverter.exe <게임.zip> [저장 폴더] [--title "이름"] [--icon 그림.png] [--banner 그림.png] [--set 롬셋] [--system aes|mvs] [--region eu|jp|us] [--pack] [--lang ko|en]
Neo3dsConverter.exe <게임.zip> [게임2.zip ...] [저장 폴더] [--system aes|mvs] [--region eu|jp|us] [--pack] [--lang ko|en]
Neo3dsConverter.exe --launcher [저장 폴더]
```

- 게임 롬 zip과 `neogeo.zip`을 같은 폴더에, zip 이름은 MAME 이름 유지
- Title ID는 zip 파일명에서 고정 생성 → 같은 zip으로 다시 만들면 기존 설치 위에 덮어쓴다
- `--title`·`--icon`·`--banner`·`--set`은 zip 1개일 때만 (여러 개와 함께 쓰면 오류)
- 저장 폴더를 생략하면 zip 옆에 저장한다. `--launcher`는 `~/Downloads`(없으면 `~/Documents`)가 기본이다 (`OutputFolder.DefaultDir`)
- 결과가 2개 이상이면 저장 폴더 안의 `neo3ds-batch-YYYYMMDD-HHMMSS` 폴더로 옮기고(같은 초에 다시 돌리면 `-2`, `-3`…), `OK` 줄에 최종 경로를, 마지막 줄에 `DIR <폴더>`를 낸다. 같은 롬셋 이름이 겹치면 `<롬셋>-2`처럼 이름을 나눈다 (#404·#407)
- 창(GUI) 배치는 코어 1개를 남겨 창과 로그가 멈추지 않게 한다. 단일 변환과 CLI는 모든 코어를 쓴다 (`ParallelLimit`, #403)
- 고른 시스템(`--system`)의 BIOS가 `neogeo.zip`에 없으면 있는 쪽으로 만들고 빠진 칩 이름과 함께 경고한다 (`BiosChoice`, #418)
- `--pack`: CIA 대신 런처용 `.neo3ds` 파일 생성
- `NEO3DS_CXI=1` 환경변수: CIA와 함께 Azahar용 CXI도 생성
- `NEO3DS_DEBUG=1`: 실패 시 원문 예외와 스택 트레이스 출력 (평소에는 쉬운 말 두 문장만 낸다)
- 실패 문구: CLI·창 모두 `FailureText`(Core)의 원인+행동 두 문장만 보여 준다. 창은 로그에 원문(`FailureText.Raw`)을 남기고, CLI는 `NEO3DS_DEBUG=1`에서만 원문을 낸다 (#328·#329)

## 4. Azahar 테스트 (개발 루프)

필요 (git 제외, 로컬 준비): `tools/azahar/azahar-windows-msvc-2126.2/azahar.exe`, `roms/*.zip`.

```sh
scripts/azahar_test.sh [rom.zip]   # 기본 roms/kof98.zip
```

1. 엔진 재빌드 (`out/build.log`에 기록) → `dist/converter/tools/engine.elf`에 복사
2. `NEO3DS_CXI=1`로 CXI 빌드 → `out/` (CXI는 `out/<롬셋>.cxi`, 예: `out/kof98.cxi`)
3. Azahar 종료 후 CXI로 재실행

사전 준비: 변환기 빌드 산출물(exe + `tools\`)을 `dist/converter/`에 복사해 둔다. 스크립트는 `dist/converter/Neo3dsConverter.exe`를 사용한다.

회귀 확인:

```sh
scripts/azahar_bench.sh
```

어트랙트 데모와 대전 진입 스크린샷을 `$TEMP/claude/s/`에 저장한다 (`demo.png`, `fight.png`). 벤치 스크립트는 `roms/kof98.zip` 고정 → `out/kof98.cxi`로 실행한다.

런처 (#256):

```sh
powershell -File scripts/azahar_launcher_test.ps1 -Pack <파일.neo3ds> [-Converter <변환기 폴더, 기본 dist/converter>] [-Scenarios ok,404,cam-ok,...] [-SkipBuild]
```

`NEO3DS_RECV_TEST`로 런처를 빌드(`engine/engine_recv.elf`)한다. 이 빌드는 Azahar SD 폴더의 `3ds/neo3ds/recv_url.txt`가 있으면 카메라 대신 그 주소를 쓰고, `recv_key.txt`의 글자를 버튼으로 받으므로 창 포커스가 필요 없다. `scripts/recv_test_server.py`가 정상·오류 응답을 내고, `cam-*` 시나리오는 `scripts/recv_test_qr.py`로 만든 QR 그림을 Azahar 정지 이미지 카메라에 건다(pip으로 `qrcode`를 `out/recvtest/pydeps`에 받음). 결과는 `out/recvtest/results.txt`와 스크린샷이고, `badurl`·`b-bad`·`badpack`·`touch`는 경우마다 한 줄씩 내므로 결과 줄 수가 시나리오 수보다 많다. `touch`는 `recv_key.txt`로 좌표를 넣어 목록과 게임 화면을 조작하고, 엔진이 `recv_ui.txt`에 남긴 내용으로 판정한다. 끝나면 중단됐더라도 테스트 파일을 지우고 `launcher.txt`·`receive.log`·`qt-config.ini`와 `keys`·`states`·`saves`·`snaps` 폴더를 되돌린다. 프로세스가 강제 종료되면 복사본 `out/recvtest/settings-copy`와 게임 폴더 `games.keep`이 남고, 다음 실행이 시작할 때 이것으로 되돌린다.

`Y` 수신은 기본 빌드에 들어 있으므로 실기 시험은 기본 빌드를 쓴다. `NEO3DS_RECV_TEST` 빌드를 실기에 쓰지 않는다: 버튼 파일을 초당 10번 SD에서 찾고 커서를 옮길 때마다 상태 파일을 써서 프레임이 떨어진다.

엔진 시험용 빌드 플래그는 `EXTRA_CFLAGS=-D<플래그>`로 켠다. 값이 있는 것은 `-D<플래그>=<값>`이다. 모두 기본 빌드에서는 꺼져 있다.

| 플래그 | 용도 |
|---|---|
| `NEO3DS_RECV_TEST` | Azahar 런처 시험 훅(버튼, 터치, 주소, 공간). 실기 금지 |
| `NEO3DS_AUTOPICK` | 런처에서 2초 뒤 첫 게임 시작 |
| `NEO3DS_AUTOPLAY` | 정해진 프레임에 동전·시작을 넣고 공격하며 오른쪽으로 이동 |
| `NEO3DS_DIAG_START` | Diagnostics 화면으로 시작 |
| `NEO3DS_KEYCONFIG_AT=<프레임>` | 그 프레임에 키 설정 화면 열기 |
| `NEO3DS_KEYCONFIG_ROW=<행>` | 키 설정의 시작 커서 행 |
| `NEO3DS_SERVICE_AT=<프레임>` | 그 프레임부터 15프레임 동안 MVS 테스트 버튼 |
| `NEO3DS_STATE_TEST` | 1500프레임에 저장, 1800에 불러오기, 2100에 상태 해시 비교 → `sdmc:/neo3ds/statetest.txt` |
| `NEO3DS_BENCH` | L+R: 현재 프레임을 확대 행 신·구 코드로 30번씩 그려 시간 표시 |
| `NEO3DS_VDUMP` | L+R: 비디오 상태 저장 → `sdmc:/neo3ds/vdump_<번호>.bin` |
| `NEO3DS_AUTODUMP=<주기>` | 그 프레임 주기마다 같은 덤프 |
| `NEO3DS_YMLOG=<프레임>` | 그 프레임에 사운드 로그 저장 → `sdmc:/neo3ds/ymlog.txt` (MAME 비교용) |
| `NEO3DS_CORE_LOG` | gngeo 코어 진단 출력 |

### 무엇을 언제 돌리나

| 테스트 | 하는 일 | 못 하는 일 |
|---|---|---|
| `azahar_test.sh` | 엔진을 빌드하고 게임 하나를 단독 CXI로 실행한다 | 판정이 없어 화면을 눈으로 본다. 런처는 실행하지 않는다 |
| `azahar_launcher_test.ps1` | 런처 시나리오를 실행하고 자동 판정한다. 실기에서 만들기 어려운 오류 경로(404, 깨진 파일, 쓰기 실패, 공간 부족)와 터치 버튼(`touch`: 좌표를 넣어 목록과 게임 화면 조작)을 포함한다 | 실제 터치 정확도, 실제 카메라, 실제 성능 |
| 실기 | 최종 판단이다 | 드문 오류 경로를 다 보기 어렵다 |

| 상황 | 돌릴 것 |
|---|---|
| 기능 추가 | 그 기능의 시나리오를 `azahar_launcher_test.ps1`에 함께 추가한다 |
| 실기 있음, 일반 작업 | 빌드와 새 시나리오만 돌리고 바로 실기로 간다. 공용 코드(`ui.c`, `main.c`, `sdfiles.c`)를 고쳤으면 영향받는 기능을 실기 확인 목록에 넣는다 |
| 실기 있음, 큰 작업 후 | 요청이 있을 때 전체 시나리오를 돌리고 실기로 간다 |
| 실기 없음, 엔진 변경 | `azahar_test.sh`와 전체 시나리오를 돌린다. 터치, 프레임 루프, 카메라, 성능에 영향이 있으면 PR 본문에 `실기 확인 필요`라고 적고, 실기 결과가 나온 뒤에 머지한다 |
| 릴리스 직전 | 전체 시나리오를 한 번 돌리고 실기로 간다 |
| 사이트, 변환기만 변경 | 해당 영역의 게이트만 돌린다 (`AGENTS.md`) |

PR 본문에는 돌린 것과 돌리지 않은 것을 함께 적는다.

## 5. 실기 테스트

1. 만든 `.cia`를 SD 카드에 복사하거나, 오프라인 변환기(Windows GUI·Linux·macOS)의 **[3DS로 보내기]** 로 같은 공유기에 보낸다
2. 3DS에서 FBI → SD → 파일 선택 → Install CIA (QR로 보냈으면 FBI가 바로 설치한다)
3. HOME 메뉴에서 실행, FPS·사운드·조작 확인
4. 아래 화면 Diagnostics에서 코어 시간·메모리 확인 가능

런처 수신을 고쳤으면 다음도 확인하고, 결과를 관련 이슈 코멘트에 남긴다:

- 카메라 인식: QR을 읽은 거리, 걸린 시간, 실패 횟수 (주소 1개와 6개)
- SD 쓰기와 전송 속도: 화면의 KB/s, 끊김, 받은 파일의 해시
- HOME과 슬립: 카메라 화면과 전송 중에 눌렀을 때의 안내, 복귀 뒤 재시도
- 공간 부족: 받기 전에 거부하는지, 기존 게임이 그대로인지

보내기 조건: PC와 3DS가 같은 공유기에 있어야 한다. 방화벽이 물으면 허용하고, VPN이 켜져 있으면 실제 LAN 주소를 고른다. 3DS는 2.4GHz Wi-Fi만 된다. CIA는 CIA끼리, 팩은 팩끼리 2~6개 만들었으면 [3DS로 보내기]에서 골라 QR 하나로 보낸다. CIA와 팩은 한 배치에 섞을 수 없다.

## 6. 게임 DB 갱신

MAME `src/mame/snk/neogeo.cpp`를 받아서:

```sh
py scripts/gen_gamedb.py neogeo.cpp converter/assets/neogeo_games.json
```

## 7. 릴리스 (웹 + 오프라인 3종)

릴리스는 두 산출물이다: 웹 변환기 배포(메인) + 오프라인 변환기 패키지(3종 모두 GUI + 명령줄).

공통: `converter/Directory.Build.props`의 `<Version>`을 올린다 (단일 출처, AGENTS.md 버전 규칙).
웹용 `site/vendor/conv/version.js`는 `build_wasm.sh`가 `<Version>`에서 자동 생성한다.
`site/releases.json` 최상단에 새 항목을 넣고 `python3 scripts/gen_site_changelog.py`(사이트 패치노트)와 `python3 scripts/gen_changelog.py`(루트 `CHANGELOG.md`)를 같은 커밋에 넣는다. `scripts/site_gate.sh`가 `<Version>`·`site/releases.json`·`CHANGELOG.md`를 대조한다.

세부 내용(`d`)은 점 목록 축약형이다 (#398): 한 줄이 점 하나이고 줄바꿈으로 나눈다. 동작 변경은 `~수정/추가/표시/지원`, 사실·배경은 `~함/~됨`으로 끝내고 마침표를 쓰지 않는다. `원인:` 같은 라벨은 붙이지 않고 수치·측정 도구·재설치 조건·이슈 번호는 그대로 남긴다. 이슈 번호는 마지막 점 끝에 둔다. 영어도 같은 밀도로 명사구·과거분사로 끝낸다. 제목(`t`)은 짧은 명사구로 유지한다. 빈 점이나 `~습니다.` 종결은 `gen_site_changelog.py`의 `check_points`가 거부하므로 게이트가 실패한다.

웹 변환기 업데이트(`site/web-updates.json`)는 릴리스와 별개다: 사용자가 체감하는 웹 변환기 변경을 넣는 커밋에서 날짜 항목에 KO/EN 한 줄씩 추가하고 `python3 scripts/gen_site_changelog.py`를 다시 돌린다. `<Version>`은 올리지 않는다 (#389).

### 7.1 웹 변환기 (Pages)

`main` 푸시 1회로 GitHub Actions(`.github/workflows/pages.yml`)가 `site/`를 빌드·검증 후 Pages에 배포한다.

1. 커밋 후 `main` 푸시
2. Actions → Pages 워크플로 확인: `build`(devkitARM Docker로 `engine.elf` 빌드 +
   emsdk로 WASM 3종 빌드 + `site/` 검증 게이트 + `conv.test.mjs`) → `deploy`
3. https://zzcx88.github.io/neo3ds/convert.html 에서 변환 1회 확인

배포물 (`site/`, 전부 정적):

**영어가 기본**(루트), 한국어는 `/ko/` (#141). 저작 원본은 한국어 `site/ko/*.html` + 게임 DB이고,
루트 7페이지는 생성물이다.

- `index.html` — 소개 및 오프라인 변환기 3종 다운로드 (EN, 생성물). `ko/index.html` — 한국어 원본
- `convert.html` — 웹 변환기 (EN, 생성물) · per-game CIA · `.neo3ds` 팩 · 배치. `ko/convert.html` — 한국어 원본
- `download.html` — 다운로드·설치 (EN, 생성물): 런처 CIA QR·업데이트·SD 설치, 게임별 CIA 설치.
  `ko/download.html` — 한국어 원본
- `compat.html` — 호환 롬셋 282종 표 (EN, 생성물, JS 없이 크롤 가능). `ko/compat.html` — 한국어판
- `privacy.html` — 사용 통계·개인정보 (EN, 생성물). `ko/privacy.html` — 한국어 원본.
  `index.html`·`convert.html`·`download.html` 푸터에서 링크한다 (#125)
- `manual.html` — 3DS 사용 안내: 런처·조작·아래 화면·키 설정·세이브 경로 (EN, 생성물).
  `ko/manual.html` — 한국어 원본. 조작 표는 README와 같아야 하고 `site_gate.sh`가 대조한다 (#162)
- `changelog.html` — 패치노트: 두 탭 (EN·KO 둘 다 생성물, CSS 전용 탭이라 JS 없음).
  **오프라인 변환기·런처·엔진 릴리스 타임라인**이 기본 탭이고 출처는 `site/releases.json`, **웹 변환기 업데이트** 탭은 `site/web-updates.json`(날짜별 KO/EN 한 줄 요약 + 변경 목록, 최신순)이다. 웹 탭은 버전이 없으므로 버전 자리에 날짜당 한 줄 요약을 쓰고 타임라인 모양은 같다 (#389). 두 탭 모두 항목은 볼드 제목 한 줄 + 그 아래 점 목록이고, 점 하나가 문장 하나다 (#398).
  웹 변환기에서 사용자가 체감하는 변경은 그 변경을 넣는 커밋에서 웹 업데이트 항목 하나를 함께 추가한다 — 웹 전용 변경은 `<Version>`을 올리지 않는다.
  릴리스마다 `site/releases.json` 항목 하나를 추가하고 `python3 scripts/gen_site_changelog.py`를 돌린다. 최상단 버전이 `<Version>`과 다르면 게이트 실패 (#166)
- `series/<slug>.html` — 시리즈별 롬셋 랜딩 페이지 12종 (EN·KO 둘 다 생성물, #186). `ko/series/<slug>.html` — 한국어판.
  시리즈 정의는 `scripts/site_series_data.py`, 게임 행은 `neogeo_games.json`에서 온다. 두 소개 페이지가 모든 시리즈를 링크해야 한다 (#198)
- `llms.txt` — AI 검색용 요약 (손으로 쓴다). 롬셋 수·시리즈 링크가 게임 DB와 어긋나면 `scripts/check_llms_txt.py`가 실패한다 (#351)
- `sitemap.xml`, `media/og.png`(EN 카드), `media/og-ko.png`(KO 카드), `media/favicon.svg` — 색인·공유 (#130).
  카드 아트를 다시 만들면 `og:image` URL의 `?v=N`을 올린다 — 스크래퍼가 URL로 캐시하므로 그대로면 옛 그림이 계속 보인다 (#213)
- `vendor/` — WASM 3종 + `engine.elf` + `neogeo_games.json` (CI가 빌드·스테이징, git 제외)

`index.html`·`convert.html`·`download.html`·`compat.html`·`manual.html`·`changelog.html`은 Umami Cloud 트래커(`data-domains="zzcx88.github.io"`)를 싣고,
변환 페이지는 `convert_start`(모드, 배치면 `batch:3-5`처럼 규모 접미), `convert_done`(게임),
`convert_fail`(게임, `load/bios`처럼 단계/사유 — romfs 실패는 `romfs/oom`·`romfs/wasm`·
`romfs/game-db`로 분해), `convert_save`(다운로드 클릭의 출력 모드),
`feedback_submit`(제보 전송 1회, 속성 없음) 다섯 이벤트만 보낸다.
게임 식별자는 공개 카탈로그의 롬셋 이름(`set`)뿐이며 zip 파일명은 보내지 않는다 (#125·#175·#189, ADR 0001).
romfs 실패 사유 분해도 `stage` 한 속성에 접는 것이라 이벤트·속성 수는 그대로다 (#341).

생성물은 손으로 고치지 않는다. 한국어 원본을 고치고 아래를 실행해 산출물을 같이 커밋한다:

```bash
python3 scripts/gen_site_games.py    # site/games.js + compat.html (EN) + ko/compat.html
python3 scripts/gen_site_series.py   # site/series/*.html + ko/series/*.html (출처: site_series_data.py + 게임 DB)
python3 scripts/gen_site_changelog.py  # site/changelog.html + ko/changelog.html (출처: site/releases.json + site/web-updates.json)
node scripts/gen_site_i18n.mjs       # site/{index,convert,download,privacy,manual}.html (EN 문자열 출처: site/app.js 의 EN 표)
python3 scripts/gen_site_seo.py      # site/sitemap.xml
```

공유 카드는 `scripts/og/og.html`을 1200×630으로 렌더해 만든다 (저장소 루트에서 `python3 -m http.server` 후):

```bash
chrome --headless=new --window-size=1200,630 --screenshot=site/media/og.png \
  "http://127.0.0.1:8099/scripts/og/og.html?lang=en"
chrome --headless=new --window-size=1200,630 --screenshot=site/media/og-ko.png \
  "http://127.0.0.1:8099/scripts/og/og.html?lang=ko"
```

CI는 같은 생성기를 돌려 산출물이 커밋본과 같은지 확인한다 (`--check` / `git diff --exit-code`).
`site/` 검증 게이트(`bash scripts/site_gate.sh`, PR에서도 실행): JS `node --check` · 14개 페이지 태그 균형 ·
KO 원본의 `data-i18n` 키가 모두 `app.js` EN 표에 존재 · 루트 7페이지에 `data-i18n`/한글 잔재 0 ·
통계 페이지 12개의 Umami 태그 존재 · `sitemap.xml`·canonical·hreflang·og:image(로케일별) 일치 ·
패치노트 최상단 버전 = `converter/Directory.Build.props` `<Version>` · 소개 페이지 데모의 `v<Version>` ·
`site/web-updates.json` 날짜 형식·순서와 패치노트 두 탭 구조 · 두 소개 페이지의 시리즈 링크 ·
README 조작 표 = `manual.html` · `CHANGELOG.md` 최신 · 문구의 수치·롬셋·칩 이름 보존(`check_site_facts.py`, #347) ·
`llms.txt` 대조(`check_llms_txt.py`, #351).

`check_site_facts.py`는 문구 윤문에서 숫자·롬셋 이름·대문자 약어·URL이 사라지면 실패한다.
의도한 변경이면 `--allow <토큰>`으로 승인하거나, 검토한 윤문 커밋에서만 `--save`로 기준선(`scripts/site_facts_baseline.json`)을 다시 쓴다.

수동 실행: Actions → Pages → Run workflow.
로컬 재현: `bash scripts/build_wasm.sh` (전제: §1 엔진 빌드 + emsdk) 후 `site/`를 정적 서버로.

소개 페이지의 3D 모델을 바꾸면 문법 검사 외에 실제 브라우저의 그리기 검사도 돌린다 (#394).
본체 배경이 버튼이나 화면을 가리는 문제는 문법·회전 수학 검사만으로 발견할 수 없다.
설치물과 캡처는 `out/`에 두고 커밋하지 않는다.

```sh
npm install --prefix out/site-browser --no-save --package-lock=false playwright@1.65.0
node out/site-browser/node_modules/playwright/cli.js install webkit chromium
node scripts/test_intro_device_render.mjs
BROWSER=chromium node scripts/test_intro_device_render.mjs
WIDTH=320 node scripts/test_intro_device_render.mjs
BROWSER=chromium WIDTH=1440 node scripts/test_intro_device_render.mjs
```

검사는 임시 로컬 서버를 직접 열고 종료하며, 기본 브라우저는 데스크톱 WebKit이다.
한·영 소개 페이지에서 회전 각도별 하단 화면과 십자키·L/R·ABXY의 실제 그리기를 확인한다.
L/R이 상판·힌지 뒤에 놓이는 극단 각도는 이웃 부품의 가림을 분리해, 자기 본체 배경에
가려지는 문제와 구분해서 검사한다. 사이트의 상판·힌지나 회전 범위는 바꾸지 않는다.
**이 검사가 통과해도 실제 iPhone 확인을 대신하지 않는다.** 자동 등장과 왼쪽 위 기울기를
포함한 직접 회전 중 가림·깜빡임, 버튼 터치를 iPhone에서 재확인하고 기종·iOS·브라우저와
결과를 이슈에 남긴다. 실기 확인 전에는 #394를 닫거나 수정 완료로 표시하지 않는다.

검색 노출 기준선은 `python3 scripts/seo_baseline.py`로 배포 전후를 같은 형식으로 남긴다 (#377).
네 랜딩 URL(`/`, `/ko/`, `/convert.html`, `/ko/convert.html`)의 HTTP 상태와 title·description·
canonical·hreflang·JSON-LD, `sitemap.xml` 포함 여부를 JSON으로 출력하고, 하나라도 어긋나면
종료 코드 1이다. 네트워크가 필요하므로 `site_gate.sh`에는 넣지 않는다. Search Console·Umami
값은 계정이 필요하므로 `docs/SEO-BASELINE.md`에 사람이 적는다.

### 7.2 오프라인 변환기 패키지 (3종 GUI + 명령줄)

태그(`v1.2.3`) 푸시로 GitHub Actions(`.github/workflows/build-release.yml`)가 3종 패키지를 만들고
GitHub Release에 올린다 (#55에서 복원, #102에서 GUI 동봉).

0. `azahar_launcher_test.ps1` 전체 시나리오와 실기를 확인한다 (§4 "무엇을 언제 돌리나")
1. `site/releases.json` 맨 위에 릴리스 항목(버전·날짜·KO/EN 불릿)을 추가하고
   `python3 scripts/gen_site_changelog.py`와 `python3 scripts/gen_changelog.py`를 실행 — `<Version>` 범프와 **같은 커밋**에 넣는다.
   JSON이 `<Version>`보다 뒤처지거나 루트 `CHANGELOG.md`가 낡으면 `site_gate.sh`가 실패해 Pages 배포가 막힌다 (§7.1)
2. `<Version>` 올리기 + 태그(`v<Version>`)가 `<Version>`과 일치하는지 확인
   (CI가 검증: 태그 ≠ `<Version>`이면 실패)
3. `git tag vX.Y.Z && git push origin vX.Y.Z`
4. Actions → Release 워크플로 확인: `engine`(devkitARM Docker로 `engine.elf` 빌드) → `package-windows` + `package-unix` 매트릭스 2종
   (windows-latest + ubuntu-latest + macos-15) → `release`(Release 생성 + 4개 파일 첨부)
5. 릴리스 페이지에서 4개 파일 확인

산출물 (파일명 고정 — README·소개 페이지의 latest/download 링크가 깨지지 않게):

- `neo3ds-converter.zip` — Windows GUI (exe + `tools\` + 런처 CIA)
- `neo3ds-converter-linux-x64.zip` — Linux Desktop 단일 바이너리 (인자 없으면 창, 있으면 명령줄) + 런처 CIA
- `neo3ds-converter-osx-arm64.zip` — macOS `.app` 번들 (폴더 안) + 런처 CIA
- `neo3ds-launcher.cia` — 별도 첨부 (Windows에서 1회 생성, 3종에 동일 파일 주입)

macOS `.app`은 macOS 러너에서 ad-hoc 서명(`codesign --force --deep --sign -`) 후 `ditto`로 재압축한다 (#164).
공증은 하지 않으므로 첫 실행 경고 대응은 README를 따른다.
Unix zip의 변환기·`makerom`·`bannertool`(평면·rid 사본)은 0755여야 한다 — 압축을 풀면 바로 실행되어야 하고
변환기의 chmod는 읽기 전용 미디어 폴백일 뿐이다 (#179). CI가 `bash scripts/check_zip_modes.sh <zip> <runtime>`로
패키징 직후와 macOS `ditto` 재압축 후 두 번 검사한다(로컬에서도 같은 명령으로 확인 가능).

Windows 도구는 최신 릴리스 zip에서 부트스트랩한다(최초 1회는 수동 배치, §2).
Linux·macOS 도구는 CI가 `scripts/build_unix_tools.sh`로 소스에서 빌드한다(upstream 태그 고정).

미지원: Intel Mac, linux-arm64. Linux는 X11/XWayland 기본, Wayland 네이티브 미지원.

릴리스 롤백: 깨진 Release는 GitHub에서 삭제 후 `<Version>`을 올린 새 태그로 다시 낸다. 기존 태그를 덮어쓰지 않는다.

Desktop CI (`.github/workflows/desktop.yml`): `converter/**` 변경 시 3 OS 빌드 + Headless 테스트 + Core 테스트(도구 실행 권한) + no-ROM 스모크가 자동 실행된다. Windows는 WinForms 빌드와 테스트를 더하고, 모든 OS에서 SkiaSharp 4.153.1 통일을 검사한다.

수동 실행: Actions → Release → Run workflow (드라이런, Release 미생성. 3종 산출물은 Artifacts로 받음).
로컬 패키징: `pwsh scripts/package_release.ps1 -Runtimes win-x64 -WithLauncher`
(전제: §1 엔진 빌드 + §2 외부 도구 배치. Unix는 해당 OS에서 `bash scripts/build_unix_tools.sh` 먼저)

### 7.3 익명 제보 Worker (Cloudflare)

소개 페이지의 문제 신고 폼은 정적 페이지에서 Cloudflare Worker(`worker/`)로 POST하고, Worker가 이 저장소에
`needs-triage` 라벨 이슈를 만든다 (#188). 제보자는 계정이 필요 없고, zip 파일명·롬 데이터는 전송되지 않는다.
BIOS는 파일 대신 구성 프로필(존재·읽기 실패 여부, AES/MVS 칩 이름·지역, sfix/lo 일치·불일치, mismatch 슬롯, unknown 엔트리 수, UniBIOS 감지)만 보낸다 (#202·#203).
프라이버시 고지는 §7.1의 `privacy.html`이 담당한다 (#192).
이슈 제목 접두사·유형·본문 라벨은 페이지 언어와 무관하게 영문이다 (#231). 신고자가 입력한 증상·게임 이름·CFW는 번역하지 않고 원문 그대로 싣는다.

최초 1회:

1. `npx wrangler login`
2. fine-grained PAT 발급: 이 저장소만, `Issues: Read/Write`
3. `cd worker && npx wrangler secret put GITHUB_TOKEN`
4. (권장) `npx wrangler kv namespace create RATE` → `worker/wrangler.toml`의 KV 주석 해제 + id 입력.
   없으면 isolate 메모리 카운터로 대체된다(시간당 5건, 근사치)
5. `npx wrangler deploy` → 출력된 `https://neo3ds-report.<account>.workers.dev` 확인
6. `site/ko/index.html`의 `<meta name="neo3ds-report-endpoint" content="...">`에 그 URL을 넣고
   `node scripts/gen_site_i18n.mjs` 실행 → 같은 커밋에 KO 원본과 EN 생성물을 함께 넣는다
7. Pages 배포 후 소개 페이지에서 제보 1건 전송 → 이슈 생성 확인

운영 토큰 만료: **2027-01-28**. 만료 2주 전(2027-01-14)에 새 토큰을 발급해
`npx wrangler secret put GITHUB_TOKEN`으로 교체하고, 라이브 제보 1건 확인 후 이전 토큰을 Revoke한다.

endpoint가 비어 있으면 폼은 "지금은 제보를 받을 수 없습니다"만 표시하고 아무것도 보내지 않는다.

로컬 검증:

```bash
node --test worker/test/*.test.mjs      # 검증·본문·핸들러 계약 (GitHub 호출은 스텁)
npx wrangler dev                        # 로컬 KV/메모리 사용
curl -X POST http://127.0.0.1:8787/ -H 'Origin: http://localhost:8788' \
  -H 'Content-Type: application/json' \
  -d '{"type":"site-bug","summary":"test report","log":"","website":""}'
```

`wrangler dev`에 실제 `GITHUB_TOKEN`을 넣으면 로컬에서 진짜 이슈가 만들어진다 —
검증 후에는 스팸 이슈를 닫고, 테스트용 토큰은 쓰지 않는다.
