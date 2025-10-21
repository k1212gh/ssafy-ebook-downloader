// App.js - React UI Component (using JSX)

/**
 * E-book 다운로더의 메인 React 컴포넌트
 */
const App = () => {
    // --- React State Hooks ---
    // 1. E-book 정보
    const [pageUrl, setPageUrl] = React.useState('');
    const [imgTag, setImgTag] = React.useState('');

    // 2. 다운로드 설정
    const [startPage, setStartPage] = React.useState(1);
    const [endPage, setEndPage] = React.useState(10);
    const [saveDir, setSaveDir] = React.useState('');
    
    // 3. 인증
    const [cookie, setCookie] = React.useState('');

    // 4. PDF 설정
    const [convertToPdf, setConvertToPdf] = React.useState(true);
    const [pdfFileName, setPdfFileName] = React.useState('ebook'); // PDF 저장 파일 이름

    // 5. UI 상태
    const [logs, setLogs] = React.useState(['다운로드 대기 중...']);
    const [isDownloading, setIsDownloading] = React.useState(false); // 다운로드 중 (버튼 비활성화)
    const [isGettingCookie, setIsGettingCookie] = React.useState(false); // 쿠키 획득 중
    const [isFetchingInfo, setIsFetchingInfo] = React.useState(false); // E-book 정보 분석 중

    /**
     * [Effect] 컴포넌트 마운트 시, 메인 프로세스로부터의 다운로드 진행 상황 리스너를 설정합니다.
     * 언마운트 시, 리스너를 정리(cleanup)하여 메모리 누수를 방지합니다.
     */
    React.useEffect(() => {
        // preload.js에 정의된 API를 통해 리스너 등록
        const removeListener = window.electronAPI.onDownloadProgress((data) => {
            // 로그 추가
            setLogs(prevLogs => [...prevLogs, data.message]);
            // 작업 완료 또는 오류 시 '다운로드 중' 상태 해제
            if (data.type === 'finish' || data.type.includes('error')) {
                setIsDownloading(false);
            }
        });
        
        // 컴포넌트가 언마운트될 때 리스너를 제거하는 cleanup 함수 반환
        return () => removeListener();
    }, []); // 빈 배열: 컴포넌트 마운트 시 1회만 실행

    // --- 이벤트 핸들러 ---

    /** '폴더 선택' 버튼 클릭 시 */
    const handleSelectDir = async () => {
        const selectedPath = await window.electronAPI.selectDirectory();
        if (selectedPath) setSaveDir(selectedPath);
    };
    
    /** '자동 획득' (쿠키) 버튼 클릭 시 */
    const handleGetCookie = async () => {
        if (!pageUrl) {
            alert('먼저 1. E-book 페이지 URL을 입력해주세요.');
            return;
        }
        setIsGettingCookie(true);
        setLogs(prev => [...prev, '로그인 창을 엽니다... 로그인을 완료하면 창이 자동으로 닫힙니다.']);
        try {
            // SSAFY 사이트의 로그인 성공 시 리디렉션되는 메인 페이지
            const loginSuccessUrl = 'https://edu.ssafy.com/edu/main/index.do';
            const cookieString = await window.electronAPI.getCookie(pageUrl, loginSuccessUrl);
            setCookie(cookieString);
            setLogs(prev => [...prev, '쿠키를 성공적으로 가져왔습니다.']);
        } catch (error) {
            if (error.message.includes('사용자가')) {
                 setLogs(prev => [...prev, '쿠키 획득이 취소되었습니다.']);
            } else {
                 setLogs(prev => [...prev, `쿠키 가져오기 오류: ${error.message}`]);
            }
        } finally {
            setIsGettingCookie(false);
        }
    };

    /** '정보 자동 완성' 버튼 클릭 시 */
    const handleFetchInfo = async () => {
        if (!pageUrl) {
            alert('먼저 1. E-book 페이지 URL을 입력해주세요.');
            return;
        }
        if (!cookie) {
            alert('페이지 분석을 위해 쿠키 값이 필요합니다. 먼저 쿠키를 획득해주세요.');
            return;
        }
        setIsFetchingInfo(true);
        setLogs(prev => [...prev, '페이지 분석 중... E-book 정보를 찾습니다.']);
        try {
            // 메인 프로세스에 페이지 분석 요청 (쿠키 포함)
            const { imgTag, totalPages } = await window.electronAPI.fetchPageContent({ url: pageUrl, cookie });

            let successMessages = [];
            if (imgTag) {
                setImgTag(imgTag);
                successMessages.push('이미지 태그');
            } else {
                setLogs(prev => [...prev, '경고: 페이지에서 이미지 태그(<img class="background">)를 찾지 못했습니다.']);
            }

            if (totalPages) {
                setEndPage(totalPages);
                successMessages.push(`마지막 페이지(${totalPages})`);
            } else {
                setLogs(prev => [...prev, '경고: 페이지에서 마지막 페이지 번호를 찾지 못했습니다.']);
            }

            if (successMessages.length > 0) {
                 setLogs(prev => [...prev, `성공: ${successMessages.join(', ')} 정보를 자동으로 입력했습니다.`]);
            } else {
                 setLogs(prev => [...prev, '자동 완성 실패: 페이지에서 필요한 정보를 찾지 못했습니다.']);
            }

        } catch (error) {
            const errorMessage = `페이지 분석 오류: ${error.message}`;
            setLogs(prev => [...prev, errorMessage]);
            alert(errorMessage);
        } finally {
            setIsFetchingInfo(false);
        }
    };

    /** '다운로드 시작' 버튼 클릭 시 */
    const handleDownload = () => {
        let baseUrl, relativePath;
        
        // --- 1. 입력 값 파싱 및 검증 ---
        try {
            // E-book 페이지 URL을 기준으로 Base URL 생성 (예: .../ebook/1/index.html -> .../ebook/1/)
            const urlObject = new URL(pageUrl);
            const dirPath = urlObject.pathname.substring(0, urlObject.pathname.lastIndexOf('/') + 1);
            baseUrl = `${urlObject.protocol}//${urlObject.host}${dirPath}`;

            // 이미지 태그에서 'src' 속성값(상대 경로) 추출
            const srcMatch = imgTag.match(/src="([^"]+)"/);
            if (!srcMatch || !srcMatch[1]) throw new Error("<img> 태그에서 src 속성을 찾을 수 없습니다.");
            relativePath = srcMatch[1];
        } catch (error) {
            alert(`입력 값 처리 중 오류 발생: ${error.message}`);
            return;
        }

        // --- 2. 필수 값 검증 ---
        if (!saveDir || !cookie) {
            alert('모든 필수 항목(쿠키, 이미지 태그, 저장 폴더)을 입력해주세요.');
            return;
        }

        if (convertToPdf && !pdfFileName.trim()) {
            alert('PDF 파일 이름을 입력해주세요.');
            return;
        }

        // --- 3. 메인 프로세스에 다운로드 요청 ---
        setLogs([ '다운로드 요청 시작...', `> 기본 URL: ${baseUrl}`, `> 상대 경로: ${relativePath}` ]);
        setIsDownloading(true);
        
        window.electronAPI.downloadImages({
            baseUrl, 
            relativePath, 
            startPage: parseInt(startPage, 10),
            endPage: parseInt(endPage, 10), 
            saveDir, 
            cookie: cookie.trim(),
            convertToPdf: convertToPdf,
            pdfFileName: pdfFileName.trim()
        });
    };

    // UI 비활성화 여부를 결정하는 변수
    const isDisabled = isDownloading || isGettingCookie || isFetchingInfo;

    // --- 3. JSX 렌더링 ---
    return (
        <div className="app-container">
            <div className="header">
                <h1>E-book 이미지 다운로더</h1>
                <p>React & Electron 기반 데스크톱 앱</p>
            </div>

            {/* 1. 인증 (쿠키 획득) */}
            <div className="input-group">
                <label>1. 인증 (쿠키 획득)</label>
                <div className="field-container">
                    <div className="input-wrapper">
                        <label className="sub-label">E-book 페이지 URL (로그인 창 시작 주소)</label>
                        <input type="url" value={pageUrl} onChange={e => setPageUrl(e.target.value)} placeholder="https://.../index.html"/>
                    </div>
                    <button onClick={handleGetCookie} disabled={isGettingCookie || isDownloading} className="btn-green">
                        {isGettingCookie ? '로그인 중...' : '자동 획득'}
                    </button>
                </div>
                <div className="input-wrapper">
                    <label className="sub-label">브라우저 쿠키 값</label>
                    <textarea value={cookie} onChange={e => setCookie(e.target.value)} rows="3" placeholder="'자동 획득' 버튼을 누르거나, 개발자 도구에서 복사한 값을 붙여넣으세요."></textarea>
                </div>
            </div>

            {/* 2. E-book 정보 입력 */}
            <div className="input-group">
                <label>2. E-book 정보 입력</label>
                <div className="field-container">
                    <div className="input-wrapper">
                        <label className="sub-label">샘플 이미지 태그</label>
                        <input type="text" value={imgTag} onChange={e => setImgTag(e.target.value)} placeholder="<img class=...>" />
                    </div>
                    <button onClick={handleFetchInfo} disabled={isDisabled} className="btn-teal">
                        {isFetchingInfo ? '분석 중...' : '정보 자동 완성'}
                    </button>
                </div>
            </div>

            {/* 3. 다운로드 설정 */}
            <div className="input-group">
                <label>3. 다운로드 설정</label>
                <div className="grid-container">
                    <div className="input-wrapper">
                        <label className="sub-label">시작 페이지</label>
                        <input type="number" value={startPage} onChange={e => setStartPage(e.target.value)} min="1" />
                    </div>
                    <div className="input-wrapper">
                        <label className="sub-label">마지막 페이지</label>
                        <input type="number" value={endPage} onChange={e => setEndPage(e.target.value)} min={startPage || 1} />
                    </div>
                </div>
                <div className="field-container">
                    <div className="input-wrapper">
                        <label className="sub-label">저장할 폴더</label>
                        <input type="text" value={saveDir} readOnly placeholder="오른쪽 버튼을 눌러 폴더를 선택하세요" />
                    </div>
                    <button onClick={handleSelectDir} disabled={isDownloading || isGettingCookie} className="btn-indigo">폴더 선택</button>
                </div>

                {/* PDF 변환 체크박스 */}
                <div className="checkbox-container">
                    <input 
                        type="checkbox" 
                        id="pdf-checkbox" 
                        checked={convertToPdf} 
                        onChange={e => setConvertToPdf(e.target.checked)} 
                        disabled={isDisabled}
                    />
                    <label htmlFor="pdf-checkbox" className="sub-label">
                        다운로드 완료 후 PDF로 자동 변환
                    </label>
                </div>
                
                {/* PDF 파일 이름 입력 (체크박스 선택 시에만 보임) */}
                {convertToPdf && (
                    <div className="input-wrapper">
                        <label className="sub-label">PDF 파일 이름 (확장자 제외)</label>
                        <input 
                            type="text" 
                            value={pdfFileName} 
                            onChange={e => setPdfFileName(e.target.value)} 
                            placeholder="예: 나의 E-book"
                            disabled={isDisabled}
                        />
                    </div>
                )}
            </div>

            {/* 메인 실행 버튼 */}
            <button onClick={handleDownload} disabled={isDisabled} className="btn-primary">
                {isDownloading ? '다운로드 중...' : '다운로드 시작'}
            </button>

            {/* 로그 출력 창 */}
            <div className="log-container">
                {logs.map((log, index) => (
                    <p key={index} className={log.includes('오류') || log.includes('실패') ? 'error' : ''}>{log}</p>
                ))}
            </div>
        </div>
    );
};

// React 앱을 'root' div에 렌더링
const root = ReactDOM.createRoot(document.getElementById('root'));
root.render(<App />);