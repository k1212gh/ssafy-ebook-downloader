// preload.js

const { contextBridge, ipcRenderer } = require('electron');

/**
 * 'contextBridge'를 사용하여 메인 프로세스(main.js)와 렌더러 프로세스(App.js) 간의
 * 안전한 양방향 통신 API를 'window.electronAPI'라는 이름으로 노출합니다.
 */
contextBridge.exposeInMainWorld('electronAPI', {
    /**
     * [Invoke] 메인 프로세스에 폴더 선택 대화상자를 요청합니다.
     * @returns {Promise<string|null>} 선택된 폴더 경로 (취소 시 null)
     */
    selectDirectory: () => ipcRenderer.invoke('select-dir'),
    
    /**
     * [Send] 이미지 다운로드 시작을 메인 프로세스에 알립니다.
     * 이 함수는 'fire-and-forget' 방식이며, 응답을 기다리지 않습니다.
     * 진행 상황은 'onDownloadProgress' 리스너를 통해 수신됩니다.
     * @param {object} args - 다운로드에 필요한 모든 정보
     */
    downloadImages: (args) => ipcRenderer.send('download-images', args),
    
    /**
     * [On] 메인 프로세스로부터 'download-progress' 이벤트를 수신하는 리스너를 등록합니다.
     * @param {function} callback - (data: { type, message }) => void 형태의 콜백 함수
     * @returns {function} React의 useEffect cleanup에서 사용할 리스너 제거 함수
     */
    onDownloadProgress: (callback) => {
        const listener = (_event, value) => callback(value);
        ipcRenderer.on('download-progress', listener);
        
        // 리스너 제거 함수를 반환하여 메모리 누수를 방지합니다.
        return () => ipcRenderer.removeListener('download-progress', listener);
    },

    /**
     * [Invoke] 메인 프로세스에 로그인 윈도우 생성을 요청하고 쿠키 문자열을 기다립니다.
     * @param {string} loginUrl - 로그인 페이지 URL
     * @param {string} successUrl - 로그인이 성공했다고 판단할 리디렉션 URL
     * @returns {Promise<string>} 획득한 쿠키 문자열
     */
    getCookie: (loginUrl, successUrl) => ipcRenderer.invoke('open-login-window', { loginUrl, successUrl }),

    /**
     * [Invoke] 메인 프로세스에 페이지 HTML 분석을 요청합니다.
     * @param {object} args - { url: string, cookie: string }
     * @returns {Promise<object>} { imgTag: string|null, totalPages: number|null }
     */
    fetchPageContent: (args) => ipcRenderer.invoke('fetch-page-content', args)
});