/**
 * @author laomgba
 * @description 多线程下载器
 * @description 在下载单个文件时使用多线程下载器，在下载支持库时用多个单线程下载器
 */

import fs from 'node:fs';
import path from 'node:path';
import axios from 'axios';

class Downloader {
    // 内部变量
    _url = '';
    _threads = 1;
    _destination = '';
    _fileSize = 0;
    _chunks = [];
    _progress = 0;
    _isDownloading = false;
    _isPaused = false;
    _abortControllers = [];
    _tempDir = '';
    _startTime = 0;
    _downloadedBytes = 0;
    _previousBytes = 0;
    _speed = 0;
    _speedUpdateInterval = null;
    _maxRetries = 3;
    _resumable = false;
    _eventListeners = {};

    /**
     * 创建一个多线程下载器实例
     * @param {string} url - 要下载的文件URL
     * @param {number} threads - 下载线程数
     * @param {string} destination - 下载文件保存路径
     * @param {object} options - 额外配置选项
     * @param {number} options.maxRetries - 下载失败时的最大重试次数，默认为3
     * @param {number} options.timeout - 请求超时时间(毫秒)，默认为30000
     * @param {boolean} options.resumable - 是否尝试断点续传，默认为true
     */
    constructor(url, threads = 4, destination, options = {}) {
        this._url = url;
        this._threads = Math.max(1, Math.min(threads, 16)); // 限制线程数在1-16之间
        this._destination = destination;
        this._tempDir = path.join(path.dirname(destination), `.temp_${path.basename(destination)}`);
        this._maxRetries = options.maxRetries || 3;
        this._timeout = options.timeout || 30000;
        this._resumable = options.resumable !== false;
    }

    /**
     * 获取文件大小和支持的功能
     * @private
     */
    async _getFileInfo() {
        try {
            const response = await axios.head(this._url);

            // 获取文件大小
            const contentLength = response.headers['content-length'];
            if (!contentLength) {
                throw new Error('无法获取文件大小，服务器未返回Content-Length头');
            }

            this._fileSize = Number.parseInt(contentLength, 10);

            // 检查服务器是否支持范围请求
            const acceptRanges = response.headers['accept-ranges'];
            if (acceptRanges !== 'bytes') {
                console.warn('警告: 服务器可能不支持范围请求，将使用单线程下载');
                this._threads = 1;
            }

            return {
                fileSize: this._fileSize,
                supportsRanges: acceptRanges === 'bytes',
            };
        } catch (error) {
            throw new Error(`获取文件信息失败: ${error.message}`);
        }
    }

    /**
     * 计算每个线程的下载范围
     * @private
     */
    _calculateChunks() {
        const chunkSize = Math.floor(this._fileSize / this._threads);
        this._chunks = [];

        for (let i = 0; i < this._threads; i++) {
            const start = i * chunkSize;
            const end = i === this._threads - 1 ? this._fileSize - 1 : (i + 1) * chunkSize - 1;

            this._chunks.push({
                index: i,
                start,
                end,
                downloaded: 0,
                path: path.join(this._tempDir, `chunk_${i}`),
            });
        }

        return this._chunks;
    }

    /**
     * 创建临时目录
     * @private
     */
    async _createTempDirectory() {
        try {
            // 如果目录已存在，先删除
            if (fs.existsSync(this._tempDir)) {
                await fs.promises.rm(this._tempDir, { recursive: true, force: true });
            }

            // 创建临时目录
            await fs.promises.mkdir(this._tempDir, { recursive: true });
        } catch (error) {
            throw new Error(`创建临时目录失败: ${error.message}`);
        }
    }

    /**
     * 下载单个块
     * @param {object} chunk - 块信息
     * @private
     */
    async _downloadChunk(chunk) {
        const { index, start, end, path: chunkPath } = chunk;
        const controller = new AbortController();
        this._abortControllers[index] = controller;

        // 触发块下载开始事件
        this._emitEvent('chunkDownloadStart', {
            chunkIndex: index,
            start,
            end,
            size: end - start + 1,
            path: chunkPath,
        });

        // 检查是否可以断点续传
        let startByte = start;
        let existingBytes = 0;

        if (this._resumable && fs.existsSync(chunkPath)) {
            try {
                const stats = await fs.promises.stat(chunkPath);
                existingBytes = stats.size;

                if (existingBytes > 0 && existingBytes <= (end - start + 1)) {
                    startByte = start + existingBytes;
                    chunk.downloaded = existingBytes;
                    this._updateProgress();
                    // console.log(`断点续传块 ${index}: 从字节 ${startByte} 开始`);

                    // 触发块断点续传事件
                    this._emitEvent('chunkResumed', {
                        chunkIndex: index,
                        start,
                        end,
                        size: end - start + 1,
                        resumeFrom: startByte,
                        existingBytes,
                    });
                }
            } catch (err) {
                console.error(`检查现有块文件失败: ${err.message}`);
                existingBytes = 0;
            }
        }

        let retries = 0;
        let lastError = null;

        while (retries <= this._maxRetries) {
            try {
                const response = await axios({
                    method: 'GET',
                    url: this._url,
                    responseType: 'stream',
                    headers: {
                        Range: `bytes=${startByte}-${end}`,
                    },
                    signal: controller.signal,
                    timeout: this._timeout,
                });

                const writer = existingBytes > 0
                    ? fs.createWriteStream(chunkPath, { flags: 'a' }) // 追加模式
                    : fs.createWriteStream(chunkPath);

                let downloaded = existingBytes;
                let lastProgressReport = 0;

                await new Promise((resolve, reject) => {
                    response.data.on('data', (chunk) => {
                        downloaded += chunk.length;
                        this._downloadedBytes += chunk.length;
                        this._chunks[index].downloaded = downloaded;
                        this._updateProgress();

                        // 触发块下载进度事件（但不要太频繁，每1%触发一次）
                        const chunkSize = end - start + 1;
                        const progress = (downloaded / chunkSize) * 100;

                        if (progress - lastProgressReport >= 1 || progress >= 100) {
                            lastProgressReport = progress;
                            this._emitEvent('chunkProgress', {
                                chunkIndex: index,
                                start,
                                end,
                                size: chunkSize,
                                downloaded,
                                progress,
                            });
                        }
                    });

                    response.data.pipe(writer);

                    writer.on('finish', () => {
                        resolve();
                    });

                    writer.on('error', (err) => {
                        writer.close();
                        reject(err);
                    });

                    // 确保在错误时关闭流
                    response.data.on('error', (err) => {
                        writer.close();
                        reject(err);
                    });
                });

                // 触发块下载完成事件
                this._emitEvent('chunkDownloadComplete', {
                    chunkIndex: index,
                    start,
                    end,
                    size: end - start + 1,
                    downloaded,
                });

                // 如果成功完成，跳出重试循环
                return;
            } catch (error) {
                if (error.name === 'AbortError' || error.code === 'ECONNABORTED') {
                    // 触发块下载取消事件
                    this._emitEvent('chunkDownloadCancelled', {
                        chunkIndex: index,
                        start,
                        end,
                        downloaded: chunk.downloaded,
                    });

                    throw new Error('下载已取消');
                }

                // 触发块下载错误事件
                this._emitEvent('chunkDownloadError', {
                    chunkIndex: index,
                    start,
                    end,
                    error: error.message,
                    retries,
                    maxRetries: this._maxRetries,
                });

                lastError = error;
                retries++;

                if (retries <= this._maxRetries) {
                    const delay = 2 ** retries * 1000; // 指数退避策略
                    // console.log(`下载块 ${index} 失败，${retries}/${this._maxRetries} 次重试，等待 ${delay}ms`);
                    await new Promise(resolve => setTimeout(resolve, delay));

                    // 更新断点续传的起始位置
                    if (this._resumable && fs.existsSync(chunkPath)) {
                        try {
                            const stats = await fs.promises.stat(chunkPath);
                            existingBytes = stats.size;
                            startByte = start + existingBytes;
                            chunk.downloaded = existingBytes;
                        } catch {
                            // 如果检查文件失败，从原始位置重新开始
                            startByte = start;
                            existingBytes = 0;
                        }
                    }

                    // 触发块下载重试事件
                    this._emitEvent('chunkDownloadRetry', {
                        chunkIndex: index,
                        start,
                        end,
                        retryCount: retries,
                        maxRetries: this._maxRetries,
                        delay,
                        error: lastError.message,
                    });
                }
            }
        }

        // 如果所有重试都失败了
        throw new Error(`下载块 ${index} 失败，已重试 ${this._maxRetries} 次: ${lastError?.message || '未知错误'}`);
    }

    /**
     * 更新总体下载进度
     * @private
     */
    _updateProgress() {
        let totalDownloaded = 0;

        for (const chunk of this._chunks) {
            totalDownloaded += chunk.downloaded;
        }

        this._downloadedBytes = totalDownloaded;
        this._progress = this._fileSize > 0 ? (totalDownloaded / this._fileSize) * 100 : 0;

        // 触发进度更新事件
        this._emitEvent('progressUpdate', {
            progress: this._progress,
            downloadedBytes: this._downloadedBytes,
            totalBytes: this._fileSize,
            chunks: this._chunks.map(chunk => ({
                index: chunk.index,
                downloaded: chunk.downloaded,
                total: chunk.end - chunk.start + 1,
                progress: (chunk.downloaded / (chunk.end - chunk.start + 1)) * 100,
            })),
        });
    }

    /**
     * 合并所有块为完整文件
     * @private
     */
    async _mergeChunks() {
        try {
            // 触发合并开始事件
            this._emitEvent('mergeStart', {
                chunks: this._chunks.length,
                destination: this._destination,
                fileSize: this._fileSize,
            });

            // 确保目标目录存在
            const destDir = path.dirname(this._destination);
            if (!fs.existsSync(destDir)) {
                await fs.promises.mkdir(destDir, { recursive: true });
            }

            // 创建目标文件的写入流
            const output = fs.createWriteStream(this._destination);

            // 按顺序合并所有块
            for (let i = 0; i < this._chunks.length; i++) {
                const chunkPath = this._chunks[i].path;

                // 触发块合并开始事件
                this._emitEvent('mergeChunkStart', {
                    chunkIndex: i,
                    chunkPath,
                    progress: (i / this._chunks.length) * 100,
                });

                // 读取当前块并写入目标文件
                await new Promise((resolve, reject) => {
                    const input = fs.createReadStream(chunkPath);

                    input.on('end', resolve);
                    input.on('error', reject);
                    input.pipe(output, { end: false });
                });

                // 触发块合并完成事件
                this._emitEvent('mergeChunkComplete', {
                    chunkIndex: i,
                    chunkPath,
                    progress: ((i + 1) / this._chunks.length) * 100,
                });
            }

            // 关闭输出流
            await new Promise((resolve) => {
                output.end(resolve);
            });

            // 清理临时文件
            await this._cleanupTempFiles();

            // 触发合并完成事件
            this._emitEvent('mergeComplete', {
                destination: this._destination,
                fileSize: this._fileSize,
            });

            return this._destination;
        } catch (error) {
            // 触发合并错误事件
            this._emitEvent('mergeError', {
                error: error.message,
                destination: this._destination,
            });

            throw new Error(`合并文件块失败: ${error.message}`);
        }
    }

    /**
     * 清理临时文件和目录
     * @private
     */
    async _cleanupTempFiles() {
        try {
            // 触发清理开始事件
            this._emitEvent('cleanupStart', {
                tempDir: this._tempDir,
            });

            if (fs.existsSync(this._tempDir)) {
                await fs.promises.rm(this._tempDir, { recursive: true, force: true });
            }

            // 触发清理完成事件
            this._emitEvent('cleanupComplete', {
                tempDir: this._tempDir,
            });
        } catch (error) {
            console.error(`清理临时文件失败: ${error.message}`);

            // 触发清理错误事件
            this._emitEvent('cleanupError', {
                tempDir: this._tempDir,
                error: error.message,
            });
        }
    }

    /**
     * 开始下载文件
     * @returns {Promise<string>} 下载完成后的文件路径
     */
    async download() {
        if (this._isDownloading) {
            throw new Error('下载已在进行中');
        }

        try {
            this._isDownloading = true;
            this._isPaused = false;
            this._downloadedBytes = 0;
            this._previousBytes = 0;
            this._startTime = Date.now();
            this._speed = 0;

            // 触发下载开始事件
            this._emitEvent('downloadStart', {
                url: this._url,
                destination: this._destination,
                threads: this._threads,
            });

            // 获取文件信息
            await this._getFileInfo();

            // 触发文件信息事件
            this._emitEvent('fileInfo', {
                url: this._url,
                fileSize: this._fileSize,
                supportsRanges: this._supportsRanges,
            });

            // 计算每个线程的下载范围
            this._calculateChunks();

            // 创建临时目录
            await this._createTempDirectory();

            // 启动速度计算
            this._speedUpdateInterval = setInterval(() => this._calculateSpeed(), 1000);

            // 启动所有下载线程
            const downloadPromises = this._chunks.map(chunk => this._downloadChunk(chunk));

            // 等待所有下载完成
            await Promise.all(downloadPromises);

            // 停止速度计算
            if (this._speedUpdateInterval) {
                clearInterval(this._speedUpdateInterval);
                this._speedUpdateInterval = null;
            }

            // 合并所有块
            const filePath = await this._mergeChunks();

            this._isDownloading = false;

            // 触发下载完成事件
            this._emitEvent('downloadComplete', {
                url: this._url,
                destination: filePath,
                fileSize: this._fileSize,
                duration: (Date.now() - this._startTime) / 1000,
            });

            return filePath;
        } catch (error) {
            this._isDownloading = false;

            // 停止速度计算
            if (this._speedUpdateInterval) {
                clearInterval(this._speedUpdateInterval);
                this._speedUpdateInterval = null;
            }

            // 触发下载错误事件
            this._emitEvent('downloadError', {
                url: this._url,
                error: error.message,
                stack: error.stack,
            });

            await this._cleanupTempFiles();
            throw error;
        }
    }

    /**
     * 计算当前下载速度
     * @private
     */
    _calculateSpeed() {
        const currentTime = Date.now();
        const timeElapsed = (currentTime - this._startTime) / 1000; // 转换为秒

        if (timeElapsed > 0) {
            // 计算平均下载速度 (bytes/second)
            this._speed = this._downloadedBytes / timeElapsed;

            // 更新上一次计算的字节数，用于计算瞬时速度
            this._previousBytes = this._downloadedBytes;

            // 触发速度更新事件
            this._emitEvent('speedUpdate', {
                speed: this._speed,
                formattedSpeed: this.getFormattedSpeed(),
                downloadedBytes: this._downloadedBytes,
                totalBytes: this._fileSize,
                timeElapsed,
                estimatedTimeRemaining: this.getEstimatedTimeRemaining(),
                formattedTimeRemaining: this.getFormattedTimeRemaining(),
            });
        }
    }

    /**
     * 取消下载
     * @returns {boolean} 是否成功取消
     */
    cancel() {
        if (!this._isDownloading) {
            return false;
        }

        // 停止速度计算
        if (this._speedUpdateInterval) {
            clearInterval(this._speedUpdateInterval);
            this._speedUpdateInterval = null;
        }

        // 取消所有请求
        for (const controller of this._abortControllers) {
            if (controller) {
                controller.abort();
            }
        }

        // 重置状态
        this._isDownloading = false;
        this._isPaused = false;

        // 触发取消事件
        this._emitEvent('downloadCancelled', {
            url: this._url,
            destination: this._destination,
            downloadedBytes: this._downloadedBytes,
            totalBytes: this._fileSize,
            progress: this._progress,
        });

        // 清理临时文件
        this._cleanupTempFiles();
        return true;
    }

    /**
     * 暂停下载
     * @returns {boolean} 是否成功暂停
     */
    pause() {
        if (!this._isDownloading || this._isPaused) {
            return false;
        }

        // 标记为暂停状态
        this._isPaused = true;

        // 停止速度计算
        if (this._speedUpdateInterval) {
            clearInterval(this._speedUpdateInterval);
            this._speedUpdateInterval = null;
        }

        // 取消所有当前请求，但保留临时文件以便恢复
        for (const controller of this._abortControllers) {
            if (controller) {
                controller.abort();
            }
        }

        // 触发暂停事件
        this._emitEvent('downloadPaused', {
            url: this._url,
            destination: this._destination,
            downloadedBytes: this._downloadedBytes,
            totalBytes: this._fileSize,
            progress: this._progress,
            chunks: this._chunks.map(chunk => ({
                index: chunk.index,
                downloaded: chunk.downloaded,
                total: chunk.end - chunk.start + 1,
                progress: (chunk.downloaded / (chunk.end - chunk.start + 1)) * 100,
            })),
        });

        return true;
    }

    /**
     * 恢复下载
     * @returns {Promise<string|boolean>} 如果成功恢复，返回下载完成后的文件路径；如果无法恢复，返回false
     */
    async resume() {
        if (!this._isPaused) {
            return false;
        }

        // 重置暂停状态
        this._isPaused = false;
        this._isDownloading = true;

        // 触发恢复事件
        this._emitEvent('downloadResumed', {
            url: this._url,
            destination: this._destination,
            downloadedBytes: this._downloadedBytes,
            totalBytes: this._fileSize,
            progress: this._progress,
        });

        try {
            // 重新计算每个块的下载状态
            for (const chunk of this._chunks) {
                const chunkPath = chunk.path;

                if (fs.existsSync(chunkPath)) {
                    try {
                        const stats = await fs.promises.stat(chunkPath);
                        chunk.downloaded = stats.size;
                    } catch {
                        chunk.downloaded = 0;
                    }
                } else {
                    chunk.downloaded = 0;
                }
            }

            // 更新总进度
            this._updateProgress();

            // 重新启动速度计算
            this._startTime = Date.now();
            this._previousBytes = this._downloadedBytes;
            this._speedUpdateInterval = setInterval(() => this._calculateSpeed(), 1000);

            // 重新启动所有未完成的块的下载
            const downloadPromises = this._chunks
                .filter(chunk => chunk.downloaded < (chunk.end - chunk.start + 1))
                .map(chunk => this._downloadChunk(chunk));

            // 等待所有下载完成
            await Promise.all(downloadPromises);

            // 停止速度计算
            if (this._speedUpdateInterval) {
                clearInterval(this._speedUpdateInterval);
                this._speedUpdateInterval = null;
            }

            // 合并所有块
            const filePath = await this._mergeChunks();

            this._isDownloading = false;

            // 触发下载完成事件
            this._emitEvent('downloadComplete', {
                url: this._url,
                destination: filePath,
                fileSize: this._fileSize,
                duration: (Date.now() - this._startTime) / 1000,
            });

            return filePath;
        } catch (error) {
            this._isDownloading = false;

            // 停止速度计算
            if (this._speedUpdateInterval) {
                clearInterval(this._speedUpdateInterval);
                this._speedUpdateInterval = null;
            }

            // 触发下载错误事件
            this._emitEvent('downloadError', {
                url: this._url,
                error: error.message,
                stack: error.stack,
            });

            throw error;
        }
    }

    /**
     * 获取当前下载进度
     * @returns {number} 下载进度百分比 (0-100)
     */
    getProgress() {
        return this._progress;
    }

    /**
     * 获取下载状态
     * @returns {boolean} 是否正在下载
     */
    isDownloading() {
        return this._isDownloading;
    }

    /**
     * 获取当前下载速度（字节/秒）
     * @returns {number} 下载速度
     */
    getSpeed() {
        return this._speed;
    }

    /**
     * 获取格式化的下载速度
     * @returns {string} 格式化的下载速度（如 1.2 MB/s）
     */
    getFormattedSpeed() {
        const speed = this._speed;
        if (speed < 1024) {
            return `${speed.toFixed(2)} B/s`;
        } else if (speed < 1024 * 1024) {
            return `${(speed / 1024).toFixed(2)} KB/s`;
        } else if (speed < 1024 * 1024 * 1024) {
            return `${(speed / (1024 * 1024)).toFixed(2)} MB/s`;
        } else {
            return `${(speed / (1024 * 1024 * 1024)).toFixed(2)} GB/s`;
        }
    }

    /**
     * 获取估计的剩余下载时间（秒）
     * @returns {number|null} 估计的剩余时间（秒），如果无法计算则返回null
     */
    getEstimatedTimeRemaining() {
        if (this._speed <= 0 || !this._isDownloading) {
            return null;
        }

        const remainingBytes = this._fileSize - this._downloadedBytes;
        if (remainingBytes <= 0) {
            return 0;
        }

        return remainingBytes / this._speed;
    }

    /**
     * 获取格式化的估计剩余时间
     * @returns {string} 格式化的估计剩余时间（如 2分钟30秒）
     */
    getFormattedTimeRemaining() {
        const seconds = this.getEstimatedTimeRemaining();
        if (seconds === null) {
            return '计算中...';
        }

        if (seconds === 0) {
            return '即将完成';
        }

        if (seconds < 60) {
            return `${Math.ceil(seconds)}秒`;
        } else if (seconds < 3600) {
            const minutes = Math.floor(seconds / 60);
            const remainingSeconds = Math.ceil(seconds % 60);
            return `${minutes}分钟${remainingSeconds > 0 ? `${remainingSeconds}秒` : ''}`;
        } else {
            const hours = Math.floor(seconds / 3600);
            const minutes = Math.floor((seconds % 3600) / 60);
            return `${hours}小时${minutes > 0 ? `${minutes}分钟` : ''}`;
        }
    }

    /**
     * 获取下载文件名
     * @returns {string} 文件名
     */
    getFileName() {
        // 从目标路径中提取文件名
        return path.basename(this._destination);
    }

    /**
     * 获取下载文件信息
     * @returns {object} 下载文件信息
     */
    getDownloadInfo() {
        return {
            url: this._url,
            destination: this._destination,
            fileName: this.getFileName(),
            fileSize: this._fileSize,
            downloadedBytes: this._downloadedBytes,
            progress: this._progress,
            speed: this._speed,
            formattedSpeed: this.getFormattedSpeed(),
            estimatedTimeRemaining: this.getEstimatedTimeRemaining(),
            formattedTimeRemaining: this.getFormattedTimeRemaining(),
            isDownloading: this._isDownloading,
            threads: this._threads,
            chunks: this._chunks.map(chunk => ({
                index: chunk.index,
                start: chunk.start,
                end: chunk.end,
                downloaded: chunk.downloaded,
                progress: chunk.downloaded / (chunk.end - chunk.start + 1) * 100,
            })),
        };
    }

    /**
     * 添加事件监听器
     * @param {string} event - 事件名称
     * @param {Function} listener - 监听器函数
     * @returns {Downloader} 当前实例，用于链式调用
     */
    on(event, listener) {
        if (!this._eventListeners[event]) {
            this._eventListeners[event] = [];
        }
        this._eventListeners[event].push(listener);
        return this;
    }

    /**
     * 移除事件监听器
     * @param {string} event - 事件名称
     * @param {Function} listener - 要移除的监听器函数
     * @returns {Downloader} 当前实例，用于链式调用
     */
    off(event, listener) {
        if (!this._eventListeners[event]) {
            return this;
        }

        this._eventListeners[event] = this._eventListeners[event].filter(
            l => l !== listener,
        );
        return this;
    }

    /**
     * 添加一次性事件监听器
     * @param {string} event - 事件名称
     * @param {Function} listener - 监听器函数
     * @returns {Downloader} 当前实例，用于链式调用
     */
    once(event, listener) {
        const onceWrapper = (...args) => {
            listener(...args);
            this.off(event, onceWrapper);
        };
        return this.on(event, onceWrapper);
    }

    /**
     * 触发事件
     * @param {string} event - 事件名称
     * @param {object} data - 事件数据
     * @private
     */
    _emitEvent(event, data) {
        if (!this._eventListeners[event]) {
            return;
        }

        for (const listener of this._eventListeners[event]) {
            try {
                listener(data);
            } catch (error) {
                console.error(`事件监听器错误 (${event}):`, error);
            }
        }
    }
}

export default Downloader;
