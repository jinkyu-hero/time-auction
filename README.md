# 시간 경매

모두 같은 시간을 들고 시작해서, 버튼을 누르고 버틴 만큼 시간을 쓰는 실시간 경매 게임입니다. 라운드마다 가장 오래 버틴 사람이 승점 1점을 가져갑니다. 각자 자기 폰으로 방 코드를 입력해 들어오고, 빈자리는 컴퓨터가 채웁니다.

- 호스팅: GitHub Pages (정적 파일)
- 실시간 통신: Firebase Realtime Database + 익명 로그인
- Firebase 설정이 없으면 컴퓨터 상대 연습 모드로만 동작합니다.

## 폴더 구조

```
public/                 ← GitHub Pages로 배포되는 사이트
  index.html            화면(마크업·스타일)
  firebase-config.js    Firebase 웹 앱 설정 (직접 채워야 함)
  js/engine.js          규칙 엔진 + 컴퓨터 AI (DOM 없음, Node에서도 실행)
  js/net.js             Firebase 연결 계층
  js/app.js             화면 컨트롤러
database.rules.json     Realtime Database 보안 규칙
firebase.json           firebase-tools 설정 (규칙 배포용)
test.js                 엔진 테스트 (npm test)
.github/workflows/deploy.yml   push 시 테스트 → Pages 배포
```

## 1. Firebase 준비

1. [Firebase 콘솔](https://console.firebase.google.com)에서 프로젝트를 만듭니다.
2. **Build → Authentication → 시작하기 → Sign-in method → 익명(Anonymous)** 을 사용 설정합니다.
3. **Build → Realtime Database → 데이터베이스 만들기**. 위치는 가까운 곳(예: `asia-southeast1`)을 고르고 **잠금 모드**로 시작합니다.
4. **프로젝트 설정 → 일반 → 내 앱 → 웹 앱 추가(</>)** 로 앱을 등록하고, 표시되는 `firebaseConfig` 값을 `public/firebase-config.js`에 붙여 넣습니다. `databaseURL`이 꼭 있어야 합니다.
5. 보안 규칙을 올립니다. 둘 중 하나:
   - 콘솔의 **Realtime Database → 규칙** 탭에 `database.rules.json` 내용을 붙여 넣고 게시
   - 또는 터미널에서 `npx firebase-tools login` 후 `npx firebase-tools use --add`로 프로젝트를 고르고 `npm run deploy:rules`
6. **Authentication → 설정 → 승인된 도메인**에 `<깃허브아이디>.github.io`를 추가합니다.

> 웹용 `firebaseConfig`는 비밀값이 아니라서 공개 저장소에 올려도 됩니다. 데이터 접근은 보안 규칙이 막습니다. 더 조이고 싶으면 Google Cloud 콘솔에서 API 키에 HTTP 리퍼러 제한(`https://<아이디>.github.io/*`)을 거세요.

## 2. GitHub Pages 배포

1. 이 폴더를 새 저장소로 올립니다.
   ```bash
   git init && git add . && git commit -m "시간 경매 첫 배포"
   git branch -M main
   git remote add origin https://github.com/<아이디>/time-auction.git
   git push -u origin main
   ```
2. 저장소 **Settings → Pages → Build and deployment → Source** 를 **GitHub Actions**로 바꿉니다.
3. `main`에 push할 때마다 테스트가 돌고, 통과하면 `https://<아이디>.github.io/time-auction/` 에 배포됩니다. 진행 상황은 **Actions** 탭에서 볼 수 있습니다.

## 로컬에서 실행

```bash
npm test     # 규칙 엔진 테스트 (2~8인 무작위 1,400판, 동점·소진 시나리오, AI 승률)
npm start    # public 폴더를 로컬 서버로 열기 (모듈 스크립트라 file://로는 안 열림)
```

## 데이터 구조와 보안

```
rooms/{코드}/host            { uid, online, gj }   gj = 공개 게임 상태(JSON 문자열)
rooms/{코드}/players/{uid}   { name, hold, rep }   rep = 이번 라운드 입찰 보고
```

- 방장 기기가 판정을 맡습니다. 각 참가자는 자기 기기에서 시간을 재고 결과만 보고합니다.
- `players` 는 **본인과 방장만** 읽을 수 있습니다. 다른 참가자는 누가 버티는지, 몇 초를 썼는지 알 수 없고 승자와 점수만 받습니다.
- `host` 는 처음 만든 사람(uid)만 쓸 수 있고, 방장이 "나가기"를 누르면 방 데이터가 지워집니다.
- 방장이 창을 닫기만 하면 방 데이터가 남습니다. 오래된 방을 지우려면 콘솔에서 `rooms` 를 정리하거나, Cloud Functions 예약 작업을 추가하세요.

## 규칙 요약

1. 모두 같은 시간을 받습니다. 인원(2~8)·시간·라운드 수·준비 카운트다운은 방장이 정합니다.
2. 전원이 버튼을 누르면 준비 카운트다운이 시작됩니다. 이때 손을 떼면 시간 소모 없이 그 라운드만 불참합니다.
3. 카운트다운이 끝나면 누르고 있는 동안 내 시간이 줄어듭니다. 손을 떼면 그때까지 쓴 시간은 돌아오지 않습니다.
4. 가장 많은 시간을 쓴(가장 오래 버틴) 사람이 1점을 얻고, 0.1초 단위로 같으면 모두 1점입니다.
5. 시간을 다 쓰면 자동으로 손이 떼어지고 이후 경매에 참여할 수 없습니다.
6. 남은 시간은 서로 보이지 않고 게임이 끝나면 공개됩니다.
7. 순위는 승점이 높은 순이고, 승점이 같으면 남은 시간이 많은 사람이 앞섭니다. 둘 다 같으면 같은 순위(공동 우승)입니다.
