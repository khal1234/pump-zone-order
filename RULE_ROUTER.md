# RULE ROUTER — 펌프 존 파인더

> 저장소 간 정본 위치·공용 규칙·UI 검사기·재사용 자산은 먼저 khal1234/naru의 PROJECT_MAP.md를 확인한다.

주제마다 정본은 한 곳에만 둔다. 고칠 때는 «정본 → 이 저장소 → 빌드 차단 시험» 순으로 본다.

## 1. 공개 / 비공개 경계

| 지킴 | 규칙 |
|---|---|
| 공개 대상 | 이 저장소(`khal1234/pump-zone-order`) 하나뿐. 비공개 저장소·로컬 경로·사람 이름·개인 메모로 가는 링크나 이름을 적지 않는다(역링크 금지). |
| 자료 유입 | 공개 자료는 `scripts/sync-site-data.mjs` 로만 들어온다 — `contentHash`·검색 SHA-256·개인 표식 검사를 통과해야 복사된다. |
| 상태 | 하트·크레딧·최근 찾기·테마·존 방향은 이 기기의 `localStorage` 에만 둔다. 서버·로그인·계정 없음. |
| 개인정보 | 공개 계약·번들·화면에 개인정보·역링크 0건. |

## 2. 하트 공식 정본

| 항목 | 정본 / 규칙 |
|---|---|
| 공식 | 비공개 정본 `Pump-It-Up/_modding/scripts/nav_cost.js` 의 `COST_OF` · `spend(tokens, kind, rankOk=true)` — 읽기 전용 대조. |
| 소모 | 숏컷 1 · 아케이드 2 · 리믹스 3 · 풀송 4 |
| 회복 | A 이상(`rankOk !== false`)이면 `floor(소모/2)` 회복. 단 아케이드는 `t <= 0`(소모==보유 포함)이면 회복 없음, 풀송·리믹스는 소모==보유여도 회복. |
| 검증 예시 | 노말 아케이드 `4→3→2→0` · 프리미엄 아케이드 `6→5→4→3→2→0` · 풀송 `4→2` · 리믹스 `3→1`. 결과 0이면 같은 모드 새 크레딧(노말 4/4 · 프리미엄 6/6)으로 리셋. |
| 앱 사본 | `src/App.tsx` 의 `COST_OF` · `spend()` · `songKind()`. 곡 종류는 계약 `navIndex.channel[title].kind` → `finder.channelSongs` 순, 없으면 아케이드. |
| 버튼·토스트 | `[플레이 완료]` 문구 `♥N → ♥M` / 리셋 `♥N → 크레딧 완료` + «A 이상 기준» 보조 문구·툴팁. 결과 복귀 · 4초 `되돌리기 ↶`. |
| 방출(eject) | 정본 `nav_cost.js` 의 `CHAN_NEED` · `eject()`(숏컷 1 · 리믹스 3 · 풀송 4). 풀송/리믹스 채널 안에서 남은 하트로 못 쓰게 되면 로비(홈)로 방출 + «하트가 부족해 홈으로 돌아왔어요» 토스트, 하트 1개면 숏컷 채널 밖에서 방출. 검색 결과·리셋은 그대로, 4초 `되돌리기 ↶`. |

## 3. 자료 · 검증 태그 · 계약

| 주제 | 정본 → 여기 |
|---|---|
| 위치 계약 | 비공개 XSanity 검증 계약 → `scripts/sync-site-data.mjs` → `public/data/<contentHash>.json` + 포인터 `public/data/current.json`. 해시 파일은 손으로 고치지 않는다. |
| 곡 검색 | `public/data/nav_search.js` (계약 `search.sha256` 이 결박) |
| 검증 태그 | `Pump-It-Up/_modding/out/joined_charts.csv`(5key 성향 태그, 가중치 0.5 이상) + `Pump-It-Up/_modding/out/skill_tags.csv`(달리기) → 계약 `finder.chartMeta[곡][채보]` 의 `tags` · `twistTags` · `const5key` |
| 칩 표시 | 모양 태그 먼저, 성향 태그 가중치 순, «틀기» 맨 뒤 — 최대 3개. 첫 틀기 시각(`twistSec`)은 숨김. |
| 공개 범위 | 게임 사실 정보만. 판독 근거 등급·작업 메모·3D 뷰어 링크는 공개 계약/화면에 넣지 않는다. |

## 4. 배포 · 자동 갱신 · 차단

| 단계 | 경로 / 명령 |
|---|---|
| 빌드 차단 시험 | `scripts/test-site.mjs` 등의 `npm run check` (`test` → `build` → 모바일 증거 검사). RISE 실측 기준 `scripts/rise-observed29.json`을 빌드와 실제 위치 동선에서 독립 대조하고 `scripts/test-ux-evidence.py --verify`로 검사 ID·번들 재확인. 실패하면 배포 금지. |
| SW 자동 갱신 | `public/sw.js` `SW_VERSION` 범프(+ `?build=` 캐시 이름). `src/main.tsx` 가 `updatefound` · `controllerchange` 에서 1회 새로고침. |
| 배포 | `main` push → Vercel Production `success` → 라이브 `version.json` · `/sw.js` 버전 확인 → Playwright `390×844`. |
| 화면 불변식 | 곡 상세 한 화면(390×844) · 콘솔 오류 0 · 가로 넘침 0 · `localStorage` 만 사용. |
| 테마 바탕 | 다크 `body::before` 는 그대로 · 라이트는 `:root[data-theme="light"] body::before` 에 민트·틸 방사형 + 48px 어두운 틴트 격자(카드 대비 유지). |
