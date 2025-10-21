// preload.js

const { contextBridge, ipcRenderer } = require('electron');

// contextBridge를 사용하여 메인 프로세스와 렌더러 프로세스 간의 안전한 API를 노출합니다.
// 'electronAPI'라는 이름으로 window 객체에 API를 추가합니다.
contextBridge.exposeInMainWorld('electronAPI', {
    /**
     * 메인 프로세스를 호출하여 폴더 선택 대화상자를 엽니다.
     * @returns {Promise<string|null>} 선택된 폴더의 경로 또는 null
     */
    selectDirectory: () => ipcRenderer.invoke('select-dir'),
    
    /**
     * 이미지 다운로드에 필요한 모든 인자를 메인 프로세스로 보냅니다.
     * @param {object} args - 다운로드에 필요한 정보 (baseUrl, relativePath 등)
     */
    downloadImages: (args) => ipcRenderer.send('download-images', args),
    
    /**
     * 메인 프로세스로부터 오는 다운로드 진행 상황 이벤트를 수신하는 리스너를 설정합니다.
     * @param {function} callback - 진행 상황 데이터를 받을 콜백 함수
     * @returns {function} 리스너를 제거하는 함수
     */
    onDownloadProgress: (callback) => {
        const listener = (_event, value) => callback(value);
        ipcRenderer.on('download-progress', listener);
        // React의 useEffect cleanup 함수에서 사용할 수 있도록 리스너 제거 함수를 반환합니다.
        return () => ipcRenderer.removeListener('download-progress', listener);
    },

    /**
     * 메인 프로세스를 호출하여 로그인 창을 열고, 성공 시 쿠키 문자열을 받아옵니다.
     * @param {string} loginUrl - 로그인을 시작할 페이지 URL
     * @param {string} successUrl - 로그인이 성공했다고 판단할 페이지 URL
     * @returns {Promise<string>} 획득한 쿠키 문자열
     */
    getCookie: (loginUrl, successUrl) => ipcRenderer.invoke('open-login-window', { loginUrl, successUrl }),

    /**
     * 메인 프로세스를 호출하여 주어진 URL의 페이지 HTML 내용을 가져옵니다.
     * 인증이 필요한 페이지를 위해 쿠키를 함께 전달합니다.
     * @param {object} args - { url, cookie }를 포함하는 객체
     * @returns {Promise<string>} 페이지의 전체 HTML 문자열
     */
    fetchPageContent: (args) => ipcRenderer.invoke('fetch-page-content', args)
});

