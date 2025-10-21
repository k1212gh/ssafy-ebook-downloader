// main.js - Electron Main Process

const { app, BrowserWindow, ipcMain, dialog, session } = require('electron');
const path = require('path');
const fs = require('fs');
const axios = require('axios');
const { URL } = require('url');
const PDFDocument = require('pdfkit');
const imageSize = require('image-size');
const sharp = require('sharp'); // 1. sharp 라이브러리 추가

// 'require'로 불러온 모듈이 .default 속성을 가질 경우를 대비하여 안정성을 높입니다.
const sizeOf = imageSize.default || imageSize;

/**
 * 메인 브라우저 윈도우를 생성하고 'index.html'을 로드합니다.
 */
const createWindow = () => {
    const mainWindow = new BrowserWindow({
        width: 1000,
        height: 1050,
        webPreferences: {
            preload: path.join(__dirname, 'preload.js'),
            contextIsolation: true,
            nodeIntegration: false,
        },
    });
    mainWindow.loadFile('index.html');
};

app.whenReady().then(() => {
    createWindow();
    app.on('activate', () => {
        if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
});

app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
});

// --- IPC 핸들러 ---

ipcMain.handle('select-dir', async () => {
    const { canceled, filePaths } = await dialog.showOpenDialog({ properties: ['openDirectory'] });
    return canceled || filePaths.length === 0 ? null : filePaths[0];
});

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
        const cleanup = () => {
            if (intervalId) clearInterval(intervalId);
            if (!loginWindow.isDestroyed()) loginWindow.close();
        };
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
        loginWindow.on('closed', () => {
            if (intervalId) clearInterval(intervalId);
            if (!promiseSettled) {
                promiseSettled = true;
                reject(new Error('사용자가 로그인 창을 닫았습니다.'));
            }
        });
    });
});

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
            const cookieParts = cookie.split(';').map(part => part.trim().split('='));
            const urlObject = new URL(url);
            for (const [name, value] of cookieParts) {
                if (name && value) {
                    await tempWindow.webContents.session.cookies.set({
                        url: urlObject.origin, name, value, domain: urlObject.hostname
                    });
                }
            }
            tempWindow.webContents.on('did-finish-load', () => {
                setTimeout(async () => {
                    try {
                        const html = await tempWindow.webContents.executeJavaScript('document.documentElement.outerHTML');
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
                }, 2000);
            });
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
 * [IPC] 이미지 다운로드 및 PDF 변환을 처리합니다.
 */
ipcMain.on('download-images', async (event, args) => {
    const { baseUrl, relativePath, startPage, endPage, saveDir, cookie, convertToPdf, pdfFileName } = args;
    const downloadedImagePaths = [];

    try {
        const fullSampleUrl = new URL(relativePath, baseUrl).href;
        const match = /(.*?)(\d+)(\.[^.?]+.*)?$/.exec(fullSampleUrl);
        if (!match) {
            return event.reply('download-progress', { type: 'error-critical', message: '오류: 이미지 URL에서 숫자 패턴을 찾을 수 없습니다.' });
        }
        const [, urlPrefix, pageNumStr, urlSuffix = ''] = match;
        const numPadding = pageNumStr.length;
        const headers = {
            'Referer': baseUrl, 'Cookie': cookie,
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/91.0.4472.124 Safari/537.36'
        };

        for (let i = startPage; i <= endPage; i++) {
            const pageStr = String(i).padStart(numPadding, '0');
            const imageUrl = `${urlPrefix}${pageStr}${urlSuffix.split('?')[0]}`;
            const fileExtension = path.extname(new URL(imageUrl).pathname) || '.jpg';
            const fileName = `${i}${fileExtension}`;
            const savePath = path.join(saveDir, fileName);
            event.reply('download-progress', { type: 'log', message: `(${i}/${endPage}) 다운로드 중... -> ${fileName}` });
            try {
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
        
        // --- PDF 변환 로직 (이미지 압축 추가) ---
        if (convertToPdf && downloadedImagePaths.length > 0) {
            event.reply('download-progress', { type: 'log', message: '다운로드 완료. PDF 변환을 시작합니다...' });
            
            const bookTitle = (pdfFileName && pdfFileName.trim()) ? pdfFileName.trim() : (path.basename(saveDir) || 'ebook');
            const pdfPath = path.join(saveDir, `${bookTitle}.pdf`);

            try {
                // PDF 생성을 Promise로 감싸 비동기 완료를 보장
                // for...of 루프 내부에서 await를 사용하기 위해 전체 로직을 async 함수로 변경
                const createPdf = async () => {
                    const doc = new PDFDocument({ 
                        autoFirstPage: false,
                        compress: true
                    });
                    const stream = fs.createWriteStream(pdfPath);
                    doc.pipe(stream);

                    for (const imgPath of downloadedImagePaths) {
                        try {
                            // 2. (수정) sharp를 사용하여 이미지를 읽고 압축합니다.
                            //    .jpeg({ quality: 80 }) : JPG 형식으로 80% 품질로 압축합니다. (가장 효과적인 용량 감소)
                            //    .toBuffer() : 압축된 이미지 데이터를 버퍼로 변환합니다.
                            const compressedImageBuffer = await sharp(imgPath)
                                .jpeg({ quality: 80 })
                                .toBuffer();
                            
                            // 압축된 이미지 버퍼로 크기를 분석합니다.
                            const dimensions = sizeOf(compressedImageBuffer);
                            
                            doc.addPage({
                                size: [dimensions.width, dimensions.height],
                                margins: { top: 10, bottom: 10, left: 10, right: 10 }
                            });

                            // 압축된 이미지 버퍼를 PDF에 추가합니다.
                            doc.image(compressedImageBuffer, 10, 10, {
                                width: dimensions.width - 20,
                                height: dimensions.height - 20
                            });
                        } catch (imgErr) {
                            event.reply('download-progress', { type: 'error-download', message: `PDF 오류: ${path.basename(imgPath)} 처리 실패 - ${imgErr.message}` });
                        }
                    }
                    
                    doc.end();

                    // 스트림이 완료될 때까지 기다리는 Promise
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

