import fs from 'node:fs';
import path from 'node:path';
import AdmZip from 'adm-zip';
import axios from 'axios';
import download from 'download';

class LegacyForgeInstaller {
    constructor(rootDir, gameJson, mirror = true) {
        this._rootDir = rootDir;
        this._json = JSON.parse(gameJson);
        this._useMirror = mirror;
        // bangbang93 forge列表 后需要加游戏版本号
        this._forgeList = 'https://bmclapi2.bangbang93.com/forge/minecraft/';
        // bangbang93 forge下载地址
        this._mirrorForgeDownload = 'https://bmclapi2.bangbang93.com/forge/download';
        // 官方maven地址
        this._maven = 'https://maven.minecraftforge.net';
        // 镜像maven地址
        this._mirrorMaven = 'https://bmclapi2.bangbang93.com/maven';
    }

    /**
     * 根据版本获取Forge列表
     * @param {string} gameVersion Minecraft游戏版本
     */
    getForgeVersionList(gameVersion) {
        // 由于官方源只能硬解ad，此处无论是国内国外都使用bangbang93获取forge列表
        return axios.get(this._forgeList + gameVersion, {
            validateStatus: () => true,
        });
    }

    /**
     * 下载forge并解压
     * @param {*} forgeVersion Forge版本
     * @param {*} gameVersion 游戏版本
     */
    downloadForgeAndUnzip(forgeVersion, gameVersion) {
        const requestPath = this._useMirror
            ? `https://maven.minecraftforge.net/net/minecraftforge/forge/${gameVersion}-${forgeVersion}/forge-${gameVersion}-${forgeVersion}-installer.jar`
            : `${this._mirrorForgeDownload}?mcversion=${gameVersion}&version=${forgeVersion}&category=installer&format=jar`;

        return download(requestPath, `${this._rootDir}\\ltmp\\minecraftforge\\${forgeVersion}`, { filename: 'installer.jar' })
            .then(() => {
                const filePath = `${this._rootDir}\\ltmp\\minecraftforge\\${forgeVersion}\\installer.jar`;
                // 解压forge安装包
                const zip = new AdmZip(filePath);
                zip.extractAllTo(`${this._rootDir}\\ltmp\\forgeinstaller\\${forgeVersion}`, true);
                return `${this._rootDir}\\ltmp\\forgeinstaller\\${forgeVersion}`;
            });
    }

    /**
     * 获取Library路径
     * @param {string} name library name如com.x:abc:1.2.3 => /com/x/abc/1.2.3/abc-1.2.3.jar
     * @param {string} gap 分割，如/和\\
     */
    _getLibraryPath(name, gap = '/') {
        let pathStr = '';
        if (!name.includes('@')) {
            const [groupID, artifactID, version, classifier] = name.split(':');
            const classifierPart = classifier ? `-${classifier}` : '';
            pathStr = `${gap === '\\' ? '' : '/'}${groupID.split('.').join('/')}/${artifactID}/${version}/${artifactID}-${version}${classifierPart}.jar`;
        } else {
            const [groupID, artifactID, versionPart] = name.split(':');
            const format = name.split('@')[1];
            const version = versionPart.split('@')[0];
            pathStr = `${gap === '\\' ? '' : '/'}${groupID.split('.').join('/')}/${artifactID}/${version}/${artifactID}-${version}.${format}`;
        }
        return pathStr.split('/').join(gap);
    }

    _downloadLibrary(url, to, step, stepCount, callback) {
        download(url, path.dirname(to), { filename: path.basename(to) })
            .then(() => callback(true, step, stepCount))
            .catch(() => callback(false, step, stepCount));
    }

    _shouldDownloadLibrary(library) {
        const noClientServerReq = typeof library.clientreq === 'undefined' && typeof library.serverreq === 'undefined';
        return noClientServerReq || library.clientreq === true;
    }

    _getLibraryDownloadUrl(urlPath) {
        if (!this._useMirror) {
            return Promise.resolve(this._maven + urlPath);
        }

        return axios.head(this._mirrorMaven + urlPath, { validateStatus: () => true })
            .then((res) => {
                if (res.status >= 200 && res.status < 300) {
                    return this._mirrorMaven + urlPath;
                }
                return this._maven + urlPath;
            });
    }

    /**
     * 下载Libraries
     * @param {string} installProfileJson install_profile.json文件
     * @param {function(boolean, step, stepCount)} callback 回调函数
     */
    downloadLibraries(installProfileJson, callback = () => {}) {
        const libraries = JSON.parse(installProfileJson).versionInfo.libraries;

        for (let i = 1; i < libraries.length; i++) {
            const library = libraries[i];

            if (!this._shouldDownloadLibrary(library)) {
                continue;
            }

            const urlPath = this._getLibraryPath(library.name);
            const filePath = `${this._rootDir}\\libraries\\${this._getLibraryPath(library.name, '\\')}`;

            this._getLibraryDownloadUrl(urlPath)
                .then((url) => {
                    this._downloadLibrary(url, filePath, i, libraries.length, callback);
                });
        }
    }

    /**
     * 将Forge从安装包移动到library（必要的）
     * @param {string} forgeVersion forge版本
     * @param {string} installProfileJson install_profile.json文件
     */
    moveForge(forgeVersion, installProfileJson) {
        const installData = JSON.parse(installProfileJson);
        const gameVersion = installData.versionInfo.libraries[0].name.split(':')[2];
        const from = `${this._rootDir}\\ltmp\\forgeinstaller\\${forgeVersion}\\forge-${gameVersion}-universal.jar`;
        const to = `${this._rootDir}\\libraries\\${this._getLibraryPath(installData.versionInfo.libraries[0].name, '\\')}`;
        const dirname = path.dirname(to);

        return fs.promises.mkdir(dirname, { recursive: true })
            .then(() => fs.promises.copyFile(from, to))
            .then(() => true);
    }

    /**
     * 导出混合后的json
     * @param {string} installProfileJson install_profile.json文件
     */
    exportFullJson(installProfileJson) {
        const installData = JSON.parse(installProfileJson);
        const libraries = installData.versionInfo.libraries;

        const parsedLibraries = libraries.map(library => ({
            name: library.name,
            downloads: {
                artifact: {
                    path: this._getLibraryPath(library.name),
                    url: library.url === '' ? '' : this._maven + this._getLibraryPath(library.name),
                },
            },
        }));

        this._json.libraries = [...this._json.libraries, ...parsedLibraries];
        this._json.mainClsss = installData.versionInfo.mainClass;
        this._json.minecraftArguments = installData.versionInfo.minecraftArguments;

        return this._json;
    }
}

export default LegacyForgeInstaller;
