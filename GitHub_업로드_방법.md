# GitHub 에 올려서 웹 앱으로 쓰기 (GitHub Pages)

APK 빌드가 필요 없습니다. 파일을 올리고 설정 한 번만 하면 인터넷 주소가 생깁니다.

## 1. 저장소 만들기
1. https://github.com 로그인 → 오른쪽 위 **+** → **New repository**
2. Repository name: `health-web` → **Public** 선택 → **Create repository**
   - 무료 계정은 **Public** 저장소에서만 GitHub Pages 를 쓸 수 있습니다.

## 2. 파일 올리기
1. 저장소 화면에서 **uploading an existing file** 클릭
2. `헬스웹버젼` 폴더 **안의** 파일과 폴더를 모두 선택해 끌어다 놓기
   - `index.html`, `manifest.webmanifest`, `sw.js`, `README.md`, `GitHub_업로드_방법.md`, `css`, `js`, `icons`
   - `헬스웹버젼` 폴더 자체가 아니라 **그 안의 내용**을 올려야 합니다 (`index.html` 이 저장소 맨 위에 있어야 함)
   - `.nojekyll`, `.gitignore` 같은 숨김 파일은 안 올라가도 괜찮습니다
3. 아래 **Commit changes** 클릭
4. 올린 뒤 저장소 화면에 `js` 폴더를 눌러 `data`, `pose`, `ui` 폴더가 모두 보이는지 확인합니다

## 3. 웹 사이트 켜기
1. 저장소의 **Settings** 탭 → 왼쪽 메뉴 **Pages**
2. **Build and deployment** → Source: **Deploy from a branch**
3. Branch: **main** , 폴더: **/ (root)** → **Save**
4. 1~2분 뒤 페이지를 새로 고치면 위쪽에 주소가 나옵니다
   - 예: `https://아이디.github.io/health-web/`
   - **Actions** 탭에서 "pages build and deployment" 가 초록 체크가 되면 완료입니다

## 4. 휴대폰에서 쓰기
1. 휴대폰 브라우저(안드로이드 Chrome, 아이폰 Safari)로 위 주소 열기
2. 동작 선택 → **카메라로 자세 체크** → 카메라 권한 **허용**
3. 앱처럼 쓰려면 홈 화면에 추가:
   - **안드로이드 Chrome**: 오른쪽 위 ⋮ → **홈 화면에 추가** (또는 **앱 설치**)
   - **아이폰 Safari**: 아래 공유 버튼(□↑) → **홈 화면에 추가**
4. 홈 화면에 **헬스** 아이콘이 생깁니다. 삭제는 아이콘을 길게 눌러 **삭제/제거**

> 주소를 카카오톡 등으로 보내면 다른 사람도 바로 쓸 수 있습니다.

## 수정하려면
1. 저장소에서 고칠 파일을 열고 연필(✏️) 아이콘 → 수정 → **Commit changes**
2. 1~2분 뒤 자동으로 사이트에 반영됩니다
3. 휴대폰은 **다시 설치할 필요 없이** 다음에 앱을 열 때 새 버전으로 자동으로 바뀝니다 ("새 버전으로 업데이트됐어요" 안내가 뜸)
4. 그래도 예전 화면이 보이면 `sw.js` 맨 위의 `VERSION` 숫자를 하나 올려(예: `health-v3`) 커밋하세요

## 사이트가 안 열리면
- **404 오류**: `index.html` 이 저장소 맨 위(폴더 안이 아니라)에 있는지 확인하세요
- **Actions 탭에 빨간 X**: 실행을 클릭 → 실패한 단계의 오류 메시지를 복사해 Claude 에게 보내 주세요
- **카메라가 안 켜짐**: 주소가 `https://` 로 시작하는지, 브라우저 설정에서 카메라가 허용돼 있는지 확인하세요
