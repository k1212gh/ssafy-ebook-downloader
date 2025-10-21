// App.js - React UI Component (using JSX)

const App = () => {
    // React Hooks to manage component state
    const [pageUrl, setPageUrl] = React.useState('');
    const [imgTag, setImgTag] = React.useState('');
    const [startPage, setStartPage] = React.useState(1);
    const [endPage, setEndPage] = React.useState(10);
    const [saveDir, setSaveDir] = React.useState('');
    const [cookie, setCookie] = React.useState('');
    const [logs, setLogs] = React.useState(['다운로드 대기 중...']);
    const [isDownloading, setIsDownloading] = React.useState(false);
    const [isGettingCookie, setIsGettingCookie] = React.useState(false);
    const [isFetchingInfo, setIsFetchingInfo] = React.useState(false);

    React.useEffect(() => {
        const removeListener = window.electronAPI.onDownloadProgress((data) => {
            setLogs(prevLogs => [...prevLogs, data.message]);
            if (data.type === 'finish' || data.type.includes('error')) {
                setIsDownloading(false);
            }
        });
        
        return () => removeListener();
    }, []);

    const handleSelectDir = async () => {
        const selectedPath = await window.electronAPI.selectDirectory();
        if (selectedPath) setSaveDir(selectedPath);
    };
    
    const handleGetCookie = async () => {
        if (!pageUrl) {
            alert('먼저 1. E-book 페이지 URL을 입력해주세요.');
            return;
        }
        setIsGettingCookie(true);
        setLogs(prev => [...prev, '로그인 창을 엽니다... 로그인을 완료하면 창이 자동으로 닫힙니다.']);
        try {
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

    const handleDownload = () => {
        let baseUrl, relativePath;
        try {
            const urlObject = new URL(pageUrl);
            const dirPath = urlObject.pathname.substring(0, urlObject.pathname.lastIndexOf('/') + 1);
            baseUrl = `${urlObject.protocol}//${urlObject.host}${dirPath}`;

            const srcMatch = imgTag.match(/src="([^"]+)"/);
            if (!srcMatch || !srcMatch[1]) throw new Error("<img> 태그에서 src 속성을 찾을 수 없습니다.");
            relativePath = srcMatch[1];
        } catch (error) {
            alert(`입력 값 처리 중 오류 발생: ${error.message}`);
            return;
        }

        if (!saveDir || !cookie) {
            alert('모든 필수 항목(쿠키, 이미지 태그, 저장 폴더)을 입력해주세요.');
            return;
        }

        setLogs([ '다운로드 요청 시작...', `> 기본 URL: ${baseUrl}`, `> 상대 경로: ${relativePath}` ]);
        setIsDownloading(true);
        const trimmedCookie = cookie.trim();
        window.electronAPI.downloadImages({
            baseUrl, relativePath, startPage: parseInt(startPage, 10),
            endPage: parseInt(endPage, 10), saveDir, cookie: trimmedCookie
        });
    };

    return (
        <div className="app-container">
            <div className="header">
                <h1>E-book 이미지 다운로더</h1>
                <p>React & Electron 기반 데스크톱 앱</p>
            </div>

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

            <div className="input-group">
                <label>2. E-book 정보 입력</label>
                <div className="field-container">
                    <div className="input-wrapper">
                        <label className="sub-label">샘플 이미지 태그</label>
                        <input type="text" value={imgTag} onChange={e => setImgTag(e.target.value)} placeholder="<img class=...>" />
                    </div>
                    <button onClick={handleFetchInfo} disabled={isFetchingInfo || isDownloading || isGettingCookie} className="btn-teal">
                        {isFetchingInfo ? '분석 중...' : '정보 자동 완성'}
                    </button>
                </div>
            </div>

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
            </div>

            <button onClick={handleDownload} disabled={isDownloading || isGettingCookie || isFetchingInfo} className="btn-primary">
                {isDownloading ? '다운로드 중...' : '다운로드 시작'}
            </button>

            <div className="log-container">
                {logs.map((log, index) => (
                    <p key={index} className={log.includes('오류') || log.includes('실패') ? 'error' : ''}>{log}</p>
                ))}
            </div>
        </div>
    );
};

const root = ReactDOM.createRoot(document.getElementById('root'));
root.render(<App />);

