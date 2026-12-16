# 나의 ToDo

할 일을 **우선순위별**로 정리하고, 타이틀을 붙인 **계획 시간표**를 만들어 두었다가 날마다 **실제 시간표**에서 했는지 체크하고, **주간·월간 이행률**을 확인하는 개인용 ToDo 앱입니다.

- 백엔드: Node.js + Express (`server/`)
- 저장소: Supabase(무료 클라우드 Postgres), 로그인은 Supabase Auth, 모든 표에 RLS(행 수준 보안)
- 화면: HTML/CSS/JavaScript (`public/`). 화면은 백엔드 API(`/api/...`)만 호출하고 Supabase를 직접 부르지 않습니다.
- 처음 버전(커밋 `eb2a5e2`)은 내 컴퓨터의 SQLite 파일(`todo.db`)에 저장했고, 지금 버전은 Supabase에 저장합니다.

자세한 요구사항과 DB 구조는 [PRD.md](PRD.md)와 [DB 구조도(ERD)](docs/erd.svg)에 있습니다.

## 화면

> 아래 기능 화면은 예시 데이터로 찍은 캡처입니다.

| 로그인 | 할 일 (우선순위별 칸) |
|---|---|
| ![로그인 화면](docs/screenshots/01-login.png) | ![할 일 화면](docs/screenshots/02-todos.png) |

| 계획 시간표 | 실제 시간표 |
|---|---|
| ![계획 시간표 화면](docs/screenshots/03-plan.png) | ![실제 시간표 화면](docs/screenshots/04-actual.png) |

| 이행률 (주간·월간) |
|---|
| ![이행률 화면](docs/screenshots/05-stats.png) |

## 작동 화면

할 일을 추가하고 → **앱 서버를 껐다 켠 뒤에도 남아 있는지** → **완료 표시** → **삭제**를 저장소별로 확인한 장면입니다. 각 캡처 위쪽 노란 띠에 저장소와 단계가 적혀 있습니다.

### 로컬 DB (SQLite, 커밋 `eb2a5e2`)

| ① 할 일 추가 직후 | ② 서버를 껐다 켠 뒤 |
|---|---|
| ![로컬 DB: 추가 직후](docs/screenshots/local-1-added.png) | ![로컬 DB: 재시작 후에도 남음](docs/screenshots/local-2-after-restart.png) |

| ③ 완료 표시 | ④ 삭제 |
|---|---|
| ![로컬 DB: 완료 표시](docs/screenshots/local-3-done.png) | ![로컬 DB: 삭제](docs/screenshots/local-4-deleted.png) |

### Supabase (지금 버전)

> 실제 계정으로 찍었습니다. 검색어로 확인용 할 일만 보이게 했고, 사용자 이름과 태그 이름은 가렸습니다.

| ① 할 일 추가 직후 | ② 서버를 껐다 켠 뒤 |
|---|---|
| ![Supabase: 추가 직후](docs/screenshots/supabase-1-added.jpg) | ![Supabase: 재시작 후에도 남음](docs/screenshots/supabase-2-after-restart.jpg) |

| ③ 완료 표시 | ④ 삭제 |
|---|---|
| ![Supabase: 완료 표시](docs/screenshots/supabase-3-done.jpg) | ![Supabase: 삭제](docs/screenshots/supabase-4-deleted.jpg) |

## 확인 기록

클라우드 전환과 RLS를 확인한 결과입니다.

- 클라우드 전환: Supabase SQL Editor에서 `supabase/schema.sql`을 실행해 "Success"가 나왔고, 표 7개·뷰 2개·함수 4개가 만들어진 것을 앱 서버의 연결 확인으로 확인했다. (2026-12-16)
- 클라우드 전환: 앱에서 추가한 할 일이 Supabase `todos` 표에 로그인한 계정 소유(`user_id` 자동 기록)로 저장되었고, 앱 서버를 껐다 켠 뒤에도 남아 있었다. (2026-12-16, 작동 화면 ②)
- RLS: Supabase에서 앱 표 7개 모두 RLS가 켜져 있고 정책이 26개 있으며, 로그인하지 않은 접근(anon)은 표·뷰·함수 모두 "권한 없음"으로 막혔다. (2026-12-16)
- RLS: 같은 `schema.sql`을 로컬 Postgres(PGlite)에서 두 사용자로 시험해, 다른 사람의 할 일 조회·수정·삭제와 남의 계정으로 추가·소유자 바꾸기가 모두 막히는 것을 확인했다. (테스트 25개 통과, 2026-12-16)

## 실행 방법

1. 패키지 설치
   ```powershell
   npm install
   ```
2. `.env.example`을 `.env`로 복사하고 Supabase 값을 채웁니다.
   - `SUPABASE_URL`: Supabase 대시보드 → Project Settings → Data API → Project URL
   - `SUPABASE_PUBLISHABLE_KEY`: Project Settings → API Keys의 publishable 키
   - secret(`service_role`) 키는 넣지 않습니다. 넣으면 서버가 시작하지 않습니다.
3. Supabase 대시보드 → SQL Editor에서 [supabase/schema.sql](supabase/schema.sql) 전체를 실행합니다.
4. 서버를 켜고 브라우저에서 http://localhost:3000 을 엽니다.
   ```powershell
   npm start
   ```

## Render 배포 (무료 Web Service 1개)

화면 파일(`public/`)도 같은 Express 서버가 보내므로 서비스 하나면 됩니다.

- Build Command: `npm ci --omit=dev`
- Start Command: `npm start`
- 환경변수: `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`
  - `PORT`, `APP_URL`, `HOST`는 넣지 않습니다. Render가 `PORT`와 공개 주소(`RENDER_EXTERNAL_URL`)를 넣어 주고, 서버는 Render에서 자동으로 `0.0.0.0`에서 요청을 받습니다.
  - 직접 연결한 도메인을 쓸 때만 `APP_URL=https://내-도메인`을 넣습니다.
- 배포 뒤 Supabase 대시보드 → Authentication → URL Configuration의 **Site URL**을 Render 공개 주소로 바꿉니다. (가입 확인 메일 링크가 이 주소로 갑니다)
- 무료 서비스는 15분 동안 요청이 없으면 잠들어서, 다음 첫 접속이 30초~1분쯤 걸릴 수 있습니다.
