## 변경 요약

<!-- 무엇이 바뀌었고 왜 필요한지 2~3줄 -->

## 관련 이슈

관련 이슈 #

## 검증

실행한 명령과 결과(통과/실패, 실패 시 첫 줄)를 적는다:

```sh
bash scripts/site_gate.sh
```

## 체크리스트

- [ ] 롬·바이오스·빌드 산출물(`engine/*.elf`, `dist/`, `out/`, `tools/`)이 커밋에 없다
- [ ] 무관한 변경이 섞이지 않았다
- [ ] 한·영 쌍 문서를 같은 커밋에서 갱신했다 (`README.md`↔`README.ko.md`, `docs/TECHNICAL.md`↔`docs/TECHNICAL.ko.md`, `site/` i18n 키)
- [ ] 생성 파일을 스크립트로 재생성했다 (`site/games.js`, `site/compat.html`, `site/ko/compat.html`, `site/series/`, `site/ko/series/`, `site/changelog.html`, `site/ko/changelog.html`, 루트 영어 페이지, `site/sitemap.xml`, `CHANGELOG.md`)
- [ ] 패치노트 세부 내용을 점 목록 축약형으로 썼다 (제목은 자기 줄, 점 하나 = 문장 하나, 마침표 생략, 이슈 번호는 마지막 점 끝 — `docs/agents/writing-style.md` 문체 규칙)
- [ ] 웹 변환기의 사용자 체감 변경이면 `site/web-updates.json`의 해당 날짜에 KO/EN 한 줄 요약과 변경 사항을 넣고 `python3 scripts/gen_site_changelog.py`를 돌렸다 (웹 전용 변경은 `<Version>`을 올리지 않는다)
- [ ] 엔진 동작을 바꿨으면 `docs/build.md` §4 기준으로 검증했다. 실기가 없으면 `azahar_test.sh`와 `azahar_launcher_test.ps1` 전체를 돌렸고 터치·프레임 루프·카메라·성능에 영향이 있으면 본문에 `실기 확인 필요`를 적었다 (Windows 전용. macOS/Linux에서 돌릴 수 없으면 PR 본문에 사유를 적었다)
- [ ] 실기 확인 없이 호환성 표를 "확인"으로 바꾸지 않았다
