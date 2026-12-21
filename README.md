# ToeStudio PPT

빌드 도구나 외부 프레임워크 없이 순수 **HTML / CSS / Vanilla JS (ES Module)** 로 동작하는 16:9(1280×720) 발표·서류 겸용 슬라이드 아키텍처입니다.

## 폴더 구조

```text
ToeStudio_PPT/
├─ preview.bat                      # Windows 로컬 미리보기 서버 실행 (18080~18099 자동 탐색)
├─ README.md
├─ shared/
│  ├─ css/
│  │  ├─ index.css                  # 공통 스타일 진입점
│  │  ├─ base/
│  │  │  ├─ tokens.css              # 60-30-10 컬러·타이포·여백 토큰
│  │  │  ├─ canvas.css              # 1280×720 고정 캔버스 및 화면 스케일
│  │  │  └─ print.css               # PDF/인쇄 전용 규칙 (@page 1280×720)
│  │  └─ components/
│  │     ├─ layout.css              # Action Title 헤더, 2/3단 그리드, 푸터
│  │     ├─ elements.css            # 카드, 표, 타임라인, KPI 박스, 뱃지
│  │     ├─ steps.css               # 발표 모드 data-step 순차 등장
│  │     └─ pointer.css             # OS 하드웨어 SVG 레이더 커서 및 클릭 리플
│  └─ js/
│     ├─ deck.js                    # 진입점 (모듈 조립)
│     ├─ core/
│     │  ├─ state.js                # slideIndex, stepIndex, mode 상태
│     │  ├─ navigator.js            # 슬라이드/스텝 이동 및 URL #해시 동기화
│     │  └─ viewport.js             # 1280×720 자동 스케일 및 전체화면
│     ├─ loader/
│     │  └─ slide-loader.js         # slides/*.html 로드 및 페이지 번호 주입
│     └─ ui/
│        ├─ controls.js             # 단축키, 슬라이드 클릭 넘기기, 하단 컨트롤 바
│        └─ pointer.js              # 하드웨어 포인터 토글(L) 및 경량 클릭 리플
└─ decks/
   └─ 2026-kosme-youth-loan/        # 중진공 청년전용창업자금 사업소개서 (24장)
      ├─ index.html                 # 덱 진입 HTML
      ├─ deck.config.js             # 덱 제목, 기본 모드, 24장 슬라이드 순서
      ├─ deck.css                   # 덱 전용 시각 컴포넌트·오버라이드
      ├─ storyboard.md              # 24장 목차 및 핵심 원고 정리
      ├─ assets/                    # 이미지·영상 등 정적 자산
      └─ slides/                    # 01-cover ~ 20-closing + section-01~04 간지 (24장)
```

## 실행 방법 (`preview.bat`)

1. 프로젝트 루트의 `preview.bat`을 더블클릭하거나 터미널에서 실행합니다.
2. 설치된 런타임(`python` → `py` → `node` 내장 HTTP 서버 → `npx serve` 순)을 자동 감지하고 `18080~18099` 중 비어 있는 첫 번째 포트에 바인딩한 뒤 기본 브라우저로 덱(`http://localhost:<PORT>/decks/2026-kosme-youth-loan/`)을 엽니다.
3. 종료하려면 실행된 콘솔 창에서 `Ctrl + C`를 누르거나 창을 닫습니다.

### 단축키, 클릭 조작 및 듀얼 모드

| 키 / 조작 | 동작 |
| --- | --- |
| `→` / `Space` / `PageDown` / **슬라이드 좌클릭** | 다음 스텝 또는 다음 슬라이드 (발표 모드) / 다음 슬라이드 (서류 모드) |
| `←` / `PageUp` | 이전 스텝 또는 이전 슬라이드 (역방향 스텝 복원 지원) |
| `Home` / `End` | 첫 슬라이드 / 마지막 슬라이드로 이동 |
| `P` | **발표 모드 (`present`)** — 1장씩 풀스크린 비율로 표시, `data-step` 순차 등장 |
| `D` | **서류 모드 (`doc`)** — 전체 슬라이드를 세로 스크롤로 열람, 모든 스텝 즉시 표시 |
| `L` | **레이저/레이더 포인터 ON/OFF 토글** (기본 ON, 하단 컨트롤 바 버튼으로도 전환 가능) |
| `F` | 전체화면 토글 |

- 하단 컨트롤 바·버튼·링크 클릭 또는 텍스트 드래그 선택 시에는 슬라이드가 넘어가지 않으며, 포인터도 자동으로 숨겨집니다.
- URL 해시(`#1`, `#2`, `#3`)로 특정 슬라이드에 바로 접근할 수 있습니다.

## 새 슬라이드 추가 방법

1. `decks/<덱-폴더>/slides/` 아래에 새 HTML 파일(예: `04-market.html`)을 생성하고 `<section class="slide">...</section>` 마크업을 작성합니다.
2. 슬라이드 진입 시 자동 순차 등장이 필요한 요소에는 `data-reveal="1"`, `data-reveal="2"`를, 발표 중 추가 클릭으로 강조할 요소에는 `data-step="1"` 속성을 추가합니다.
3. 해당 덱의 `deck.config.js` 파일 안 `slides` 배열에 `'slides/04-market.html'`을 원하는 순서에 추가합니다.
4. 페이지 번호(`04 / 04`)는 `slide-loader.js`가 자동으로 계산해 `.slide-page-number`에 주입합니다.

## PDF 저장 방법

1. Chrome 또는 Edge에서 덱 페이지를 연 뒤 `Ctrl + P`를 누릅니다.
2. 인쇄 설정에서 다음 항목을 확인합니다.
   - **대상**: `PDF로 저장`
   - **여백**: `없음` (`@page { size: 1280px 720px; margin: 0; }` 자동 적용)
   - **배경 그래픽**: **체크(켜기)**
3. 인쇄 시 화면 스케일과 하단 컨트롤 바는 자동으로 숨겨지며, 모든 `data-step` 요소가 표시된 상태로 슬라이드당 1페이지씩 출력됩니다.
