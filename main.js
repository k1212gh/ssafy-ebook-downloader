// main.js - Electron Main Process

// Electron 및 Node.js 기본 모듈
const { app, BrowserWindow, ipcMain, dialog, session } = require('electron');
const path = require('path');
const fs = require('fs');
const { URL } = require('url');

// 외부 라이브러리 (NPM)
const axios = require('axios');      // HTTP 요청
const PDFDocument = require('pdfkit'); // PDF 생성
const imageSize = require('image-size'); // 이미지 크기 측정
const sharp = require('sharp');      // 이미지 처리 및 압축

// 'require'로 불러온 모듈이 .default 속성을 가질 경우를 대비하여 안정성을 높입니다.
const sizeOf = imageSize.default || imageSize;

/**
 * 메인 브라우저 윈도우(UI)를 생성하고 'index.html'을 로드합니다.
 * Electron 앱의 진입점 역할을 합니다.
 */
const createWindow = () => {
    const mainWindow = new BrowserWindow({
        width: 1000,
        height: 1050,
        webPreferences: {
            // preload 스크립트를 지정하여 렌더러 프로세스와의 안전한 통신 채널을 설정합니다.
            preload: path.join(__dirname, 'preload.js'),
            // 보안 강화 옵션:
            contextIsolation: true, // 렌더러와 메인 프로세스의 컨텍스트 분리
            nodeIntegration: false,  // 렌더러에서 Node.js API 직접 사용 금지
        },
    });
    mainWindow.loadFile('index.html');
};

// Electron 앱이 초기화되고 준비되면 윈도우를 생성합니다.
app.whenReady().then(() => {
    createWindow();
    app.on('activate', () => {
        // macOS에서 Dock 아이콘을 클릭했을 때 창이 없으면 새로 생성합니다.
        if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
});

// 모든 윈도우가 닫혔을 때 앱을 종료합니다 (macOS 예외).
app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
});


// --- IPC 핸들러: 렌더러 프로세스 (React)의 요청을 비동기적으로 처리 ---

/**
 * [IPC Handler] 네이티브 '폴더 선택' 대화상자를 엽니다.
 * @returns {Promise<string|null>} 선택된 폴더의 절대 경로. 취소 시 null.
 */
ipcMain.handle('select-dir', async () => {
    const { canceled, filePaths } = await dialog.showOpenDialog({ properties: ['openDirectory'] });
    return canceled || filePaths.length === 0 ? null : filePaths[0];
});

/**
 * [IPC Handler] 로그인을 위한 별도의 모달 윈도우를 엽니다.
 * 특정 URL('successUrl')로 리디렉션될 때까지 기다린 후, 세션에서 쿠키를 추출하여 반환합니다.
 * @param {object} args - { loginUrl: string, successUrl: string }
 * @returns {Promise<string>} 세션 쿠키 문자열
 */
ipcMain.handle('open-login-window', (event, { loginUrl, successUrl }) => {
    return new Promise((resolve, reject) => {
        if (!loginUrl || !successUrl) {
            return reject(new Error("URL이 제공되지 않았습니다."));
        }

        const parentWindow = BrowserWindow.fromWebContents(event.sender);
        const loginWindow = new BrowserWindow({
            width: 800, height: 600, parent: parentWindow, modal: true,
            webPreferences: { contextIsolation: true, nodeIntegration: false },
        });

        loginWindow.loadURL(loginUrl);
        
        let promiseSettled = false;
        let intervalId = null;

        // 윈도우 종료 및 인터벌 제거를 위한 클린업 함수
        const cleanup = () => {
            if (intervalId) clearInterval(intervalId);
            if (!loginWindow.isDestroyed()) loginWindow.close();
        };

        // 0.5초마다 현재 URL을 확인하여 'successUrl'과 일치하는지 폴링(polling)합니다.
        const checkUrlAndResolve = async () => {
            if (promiseSettled || loginWindow.isDestroyed()) return;

            const currentURL = loginWindow.webContents.getURL();
            if (currentURL.startsWith(successUrl)) {
                promiseSettled = true;
                
                try {
                    const urlObject = new URL(loginUrl);
                    const cookies = await session.defaultSession.cookies.get({ domain: urlObject.hostname });
                    if (cookies.length > 0) {
                        const cookieString = cookies.map(c => `${c.name}=${c.value}`).join('; ');
                        resolve(cookieString);
                    } else {
                        reject(new Error('로그인은 성공했으나 쿠키를 찾을 수 없습니다.'));
                    }
                } catch (error) {
                    reject(error);
                } finally {
                    cleanup();
                }
            }
        };
        
        intervalId = setInterval(checkUrlAndResolve, 500);

        // 사용자가 수동으로 창을 닫은 경우를 처리합니다.
        loginWindow.on('closed', () => {
            if (intervalId) clearInterval(intervalId);
            if (!promiseSettled) {
                promiseSettled = true;
                reject(new Error('사용자가 로그인 창을 닫았습니다.'));
            }
        });
    });
});

/**
 * [IPC Handler] 사용자에게 보이지 않는 윈도우를 생성하여 페이지에 접근하고,
 * HTML 컨텐츠를 분석하여 이미지 태그와 전체 페이지 수를 추출합니다.
 * @param {object} args - { url: string, cookie: string }
 * @returns {Promise<object>} { imgTag: string|null, totalPages: number|null }
 */
ipcMain.handle('fetch-page-content', (event, { url, cookie }) => {
    return new Promise(async (resolve, reject) => {
        if (!url || !cookie) {
            return reject(new Error('URL과 쿠키가 모두 필요합니다.'));
        }

        const tempWindow = new BrowserWindow({ show: false, webPreferences: { contextIsolation: true } });
        
        let timeoutId = null;

        const cleanup = () => {
            if (timeoutId) clearTimeout(timeoutId);
            if (!tempWindow.isDestroyed()) tempWindow.close();
        };

        try {
            // 렌더러에서 받은 쿠키 문자열을 Electron 세션에 주입하여 인증 상태를 유지합니다.
            const cookieParts = cookie.split(';').map(part => part.trim().split('='));
            const urlObject = new URL(url);

            for (const [name, value] of cookieParts) {
                if (name && value) {
                    await tempWindow.webContents.session.cookies.set({
                        url: urlObject.origin, name, value, domain: urlObject.hostname
                    });
                }
            }

            // 페이지 로드가 완료된 후 실행
            tempWindow.webContents.on('did-finish-load', () => {
                // SPA(Single Page Application)는 JS 실행 후 DOM이 동적으로 생성되므로,
                // 2초 정도 대기 후 DOM 분석을 시도하여 안정성을 높입니다.
                setTimeout(async () => {
                    try {
                        const html = await tempWindow.webContents.executeJavaScript('document.documentElement.outerHTML');
                        
                        // 정규식을 사용하여 필요한 정보(이미지 태그, 전체 페이지)를 추출합니다.
                        const imgTagMatch = html.match(/<img class="background"[^>]*>/);
                        const pageLabelMatch = html.match(/<span class="label-page">\s*\d+\s*\/\s*(\d+)\s*<\/span>/);

                        const result = {
                            imgTag: imgTagMatch ? imgTagMatch[0] : null,
                            totalPages: pageLabelMatch ? parseInt(pageLabelMatch[1], 10) : null
                        };

                        cleanup();
                        resolve(result);

                    } catch(err) {
                         cleanup();
                         reject(err);
                    }
                }, 2000); // 2초 대기 (SPA 렌더링 시간 고려)
            });

            // 페이지 로딩이 20초 이상 걸릴 경우 타임아웃 처리
            timeoutId = setTimeout(() => {
                cleanup();
                reject(new Error('페이지 로딩 시간 초과. 네트워크 연결을 확인하세요.'));
            }, 20000);

            await tempWindow.loadURL(url);

        } catch (error) {
            cleanup();
            reject(new Error(`페이지 분석 중 오류: ${error.message}`));
        }
    });
});


/**
 * [IPC Handler] 이미지 다운로드 및 PDF 변환의 전체 과정을 처리합니다.
 * (주의: 이 핸들러는 'handle'이 아닌 'on'을 사용하므로, 렌더러에서 'send'로 호출됩니다)
 */
ipcMain.on('download-images', async (event, args) => {
    const { baseUrl, relativePath, startPage, endPage, saveDir, cookie, convertToPdf, pdfFileName } = args;
    const downloadedImagePaths = [];

    try {
        // --- 1. 이미지 다운로드 ---
        const fullSampleUrl = new URL(relativePath, baseUrl).href;
        
        // 이미지 URL 패턴을 분석하여 페이지 번호 부분을 동적으로 변경할 수 있도록 준비합니다.
        const match = /(.*?)(\d+)(\.[^.?]+.*)?$/.exec(fullSampleUrl);
        if (!match) {
            return event.reply('download-progress', { type: 'error-critical', message: '오류: 이미지 URL에서 숫자 패턴을 찾을 수 없습니다.' });
        }
        
        const [, urlPrefix, pageNumStr, urlSuffix = ''] = match;
        const numPadding = pageNumStr.length; // 페이지 번호의 자릿수 (예: '001' -> 3)
        const headers = {
            'Referer': baseUrl, 'Cookie': cookie,
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/91.0.4472.124 Safari/537.36'
        };

        // 지정된 페이지 범위만큼 순차적으로 다운로드 실행
        for (let i = startPage; i <= endPage; i++) {
            const pageStr = String(i).padStart(numPadding, '0'); // '1' -> '001'
            const imageUrl = `${urlPrefix}${pageStr}${urlSuffix.split('?')[0]}`; // 쿼리 스트링 제거
            const fileExtension = path.extname(new URL(imageUrl).pathname) || '.jpg';
            const fileName = `${i}${fileExtension}`;
            const savePath = path.join(saveDir, fileName);

            event.reply('download-progress', { type: 'log', message: `(${i}/${endPage}) 다운로드 중... -> ${fileName}` });

            try {
                // 대용량 파일을 메모리에 모두 올리지 않기 위해 스트림(stream) 방식으로 처리합니다.
                const response = await axios({ method: 'get', url: imageUrl, headers, responseType: 'stream' });
                const writer = fs.createWriteStream(savePath);
                response.data.pipe(writer);
                
                await new Promise((resolve, reject) => {
                    writer.on('finish', resolve);
                    writer.on('error', reject);
                });
                downloadedImagePaths.push(savePath);

            } catch (downloadError) {
                 event.reply('download-progress', {
                    type: 'error-download',
                    message: `오류: ${fileName} 다운로드 실패 - ${downloadError.message}`
                });
            }
        }
        
        // --- 2. PDF 변환 ---
        if (convertToPdf && downloadedImagePaths.length > 0) {
            event.reply('download-progress', { type: 'log', message: '다운로드 완료. PDF 변환을 시작합니다...' });
            
            const bookTitle = (pdfFileName && pdfFileName.trim()) ? pdfFileName.trim() : (path.basename(saveDir) || 'ebook');
            const pdfPath = path.join(saveDir, `${bookTitle}.pdf`);

            try {
                // for...of 루프 내에서 await를 사용하기 위해, PDF 생성 로직을 별도의 async 함수로 분리합니다.
                const createPdf = async () => {
                    const doc = new PDFDocument({ 
                        autoFirstPage: false, // 첫 페이지 자동 생성 방지
                        compress: true        // PDF 내용 압축
                    });
                    const stream = fs.createWriteStream(pdfPath);
                    doc.pipe(stream);

                    for (const imgPath of downloadedImagePaths) {
                        try {
                            // sharp를 사용하여 이미지를 고품질 JPG로 압축하여 용량을 줄입니다.
                            const compressedImageBuffer = await sharp(imgPath)
                                .jpeg({ quality: 80 })
                                .toBuffer();
                            
                            // 압축된 이미지 데이터(버퍼)로 크기를 분석합니다.
                            const dimensions = sizeOf(compressedImageBuffer);
                            
                            // 페이지 잘림 현상을 방지하기 위해 여백(margin)을 추가합니다.
                            doc.addPage({
                                size: [dimensions.width, dimensions.height],
                                margins: { top: 10, bottom: 10, left: 10, right: 10 }
                            });

                            // 여백을 고려한 위치에 이미지를 삽입합니다.
                            doc.image(compressedImageBuffer, 10, 10, {
                                width: dimensions.width - 20, // (좌측 여백 10 + 우측 여백 10)
                                height: dimensions.height - 20 // (상단 여백 10 + 하단 여백 10)
                            });
                        } catch (imgErr) {
                            // 특정 이미지 처리 실패 시에도 전체 프로세스를 중단하지 않습니다.
                            event.reply('download-progress', { type: 'error-download', message: `PDF 오류: ${path.basename(imgPath)} 처리 실패 - ${imgErr.message}` });
                        }
                    }
                    
                    doc.end();

                    // 파일 쓰기(stream)가 완전히 끝날 때까지 기다립니다.
                    await new Promise(resolve => stream.on('finish', resolve));
                };

                await createPdf();
                
                event.reply('download-progress', { type: 'log', message: `✅ PDF 생성 완료: ${pdfPath}` });

            } catch (pdfError) {
                event.reply('download-progress', { type: 'error-critical', message: `PDF 생성 실패: ${pdfError.message}` });
            }
        }

        event.reply('download-progress', { type: 'finish', message: '모든 작업이 완료되었습니다.' });

    } catch (error) {
        event.reply('download-progress', { type: 'error-critical', message: `치명적 오류: ${error.message}` });
    }
});

