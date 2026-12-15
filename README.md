# 6학년 우리반 학급관리 웹 앱

[PRD.md](PRD.md) 요구사항에 맞춰 제작된 학급경제교실 + 게이미피케이션 학급 운영 웹 앱입니다.

## 실행 방법

1. 터미널(PowerShell)에서 프로젝트 폴더로 이동한 뒤 실행합니다.
   ```powershell
   python app.py
   ```
2. 웹 브라우저에서 아래 주소로 접속합니다.
   - `http://localhost:5000`
3. 초기 교사 비밀번호(PIN)는 `1234`이며, 교사 화면의 **학급 설정** 탭에서 변경할 수 있습니다.
4. 데이터는 같은 폴더의 `class_app.db`(SQLite)에 자동 저장됩니다.

## 테스트 실행

```powershell
python -m unittest discover -s tests -v
```
