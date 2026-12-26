# Pump Zone Finder

PIU PHOENIX 2의 곡 위치를 휴대폰에서 빠르게 찾는 정적 웹앱과 근거 자료다.

## 사이트 실행

```bash
npm install
npm run dev
```

검증과 배포용 빌드는 다음 한 명령으로 실행한다.

```bash
npm run check
```

사이트는 `public/data/current.json`이 가리키는 버전 고정 계약을 읽는다. 검색 규칙은
`public/data/nav_search.js` 한 파일을 「담에 할 것」 화면과 공유한다. CSV는 사이트가 직접
읽지 않으며 사용자가 관리할 대상도 아니다.

XSanity의 검증된 계약을 이 저장소로 옮길 때는 다음 생성기를 쓴다.

```bash
node scripts/sync-site-data.mjs --contract <public_nav_contract.json> --search <nav_search.js>
```

같은 입력이면 같은 `contentHash`와 같은 버전 파일이 생성된다. 계약·검색 해시, 공개 대상
저장소, 개인정보·로컬 경로 표식이 맞지 않으면 복사를 중단한다.

## 위치 자료

PIU(펌프 잇 업) PHOENIX 2 오락실 설치본의 **존별 곡 순서 데이터** + 재현 스크립트.

## 무엇이 들어있나

- `out/*.csv`, `out/*.json` — 시리즈존·난이도존·전용채널 곡 순서, 근거(직독/확인/추론
  등급), 화면 번호 대조표. 방송 영상 프레임 판독 + 오락실 직접 확인으로 만들었다.
- `scripts/*.py` — 위 데이터로 인터랙티브 HTML 화면(`out/zone_map.html`)을 만드는 스크립트.

## 어떻게 쓰나

```
python scripts/make_zone_map.py
```

→ `out/zone_map.html` 생성(더블클릭으로 브라우저에서 열면 됨). Python 3.9+ 외
별도 패키지 설치 필요 없음(표준 라이브러리만 사용).

곡 순서 데이터만 필요하면 `out/level_zone_order.csv`(난이도존)·
`out/arcade_series_zone_order.csv`(시리즈존)를 바로 열어 쓰면 된다.

## 근거 등급

각 칸마다 등급이 붙어 있다 — 화면을 실제로 본 것(직독·곁칸·눈판독)과, 확인된 두
지점 사이를 순서 규칙으로 메운 추론(구간확정·추측)을 구별한다. `zone_map.html`에서
칸을 열면 등급과 시각(있으면)이 같이 뜬다.

## 범위

존별 곡 순서 데이터(`out/`)는 **PHOENIX 2까지다** — 자료를 만든 오락실 설치본에서
RISE VOL.1은 잠겨 있어 판독하지 않았다.

사이트가 읽는 위치 계약(`public/data/`)에는 RISE VOL.1 카테고리가 들어 있다. 이 곡들의
위치는 RISE VOL.1 순서를 바탕으로 한 추정(기체 미실측)이라 화면에 "추정 위치" 배지가
붙고, 시리즈존·난이도존 위치는 없다.

## 정확도

일부 칸은 아직 추론(등급 낮음)이고, 일부 존은 완전히 확인되지 않았다. 각 칸의
등급을 보고 판단할 것 — "구간확정"류는 확정이 아니라 추정이다.

## 라이선스

스크립트(`scripts/*.py`)는 MIT 라이선스(`LICENSE`)로 자유롭게 가져다 써도 된다. 곡 순서
데이터는 게임 자체의 사실 정보(어느 화면에 어느 곡이 있는가)를 정리한 것으로, 곡 제목·작곡가
등 게임 콘텐츠 자체의 저작권은 원 저작권자(안다미로)에게 있다.
