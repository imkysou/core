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
            validateStatus: () => { return true; },
        });
    }

    /**
     * 下载forge并解压
     * @param {*} forgeVersion Forge版本
     * @param {*} gameVersion 游戏版本
     */
    downloadForgeAndUnzip(forgeVersion, gameVersion) {
        const requestPath = this._useMirror ? `https://maven.minecraftforge.net/net/minecraftforge/forge/${gameVersion}-${forgeVersion}/forge-${gameVersion}-${forgeVersion}-installer.jar` : `${this._mirrorForgeDownload}?mcversion=${gameVersion}&version=${forgeVersion}&category=installer&format=jar`;
        download(requestPath, `${this._rootDir}\\ltmp\\minecraftforge\\${forgeVersion}`, { filename: 'installer.jar' }).then(() => {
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
        let path = '';
        if (!name.includes('@')) {
            const [groupID, artifactID, version, classifier] = name.split(':');
            path = `${gap === '\\' ? '' : '/'}${groupID.split('.').join('/')}/${artifactID}/${version}/${artifactID}-${version}${typeof classifier === 'undefined' ? '' : `-${classifier}`}.jar`;
        } else { // 名字中带@的需要特殊处理
            let [groupID, artifactID, version] = name.split(':');
            const format = name.split('@')[1];
            version = version.split('@')[0];
            path = `${gap === '\\' ? '' : '/'}${groupID.split('.').join('/')}/${artifactID}/${version}/${artifactID}-${version}.${format}`;
        }
        return path.split('/').join(gap);
    }

    _downloadLibrary(url, to, step, stepCount, callback) {
        download(url, path.dirname(to), { filename: path.basename(to) }).then(() => {
            callback(true, step, stepCount);
        }).catch(() => {
            callback(false, step, stepCount);
        });
    }

    /**
     * 下载Libraries
     * @param {string} installProfileJson install_profile.json文件
     * @param {function(boolean, step, stepCount)} callback 回调函数
     */
    downloadLibraries(installProfileJson, callback = () => { }) {
        const libraries = JSON.parse(installProfileJson).versionInfo.libraries;
        for (let i = 1; i < libraries.length; i++) { // i设为1，第一项跳过
            const urlPath = this._getLibraryPath(libraries[i].name);
            const filePath = `${this._rootDir}\\libraries\\${this._getLibraryPath(libraries[i].name, '\\')}`;
            if ((typeof libraries[i].clientreq === 'undefined' && typeof libraries[i].serverreq === 'undefined') || libraries[i].clientreq === true) {
                let url = '';
                if (this._useMirror) {
                    axios.head(this._mirrorMaven + urlPath, {
                        validateStatus: () => { return true; },
                    }).then((res) => {
                        if (res.status >= 200 && res.status < 300) {
                            // 文件存在，使用镜像地址
                            url = this._mirrorMaven + urlPath;
                        } else {
                            // 文件不存在，使用forge的maven
                            url = this._maven + urlPath;
                        }
                        // 下载
                        this._downloadLibrary(url, filePath, i, libraries.length, callback);
                    });
                } else {
                    // 文件不存在，使用forge的maven
                    url = this._maven + urlPath;
                    // 直接下载
                    this._downloadLibrary(url, filePath, i, libraries.length, callback);
                }
            }
        }
    }

    /**
     * 将Forge从安装包移动到library（必要的）
     * @param {string} forgeVersion forge版本
     * @param {string} installProfileJson install_profile.json文件
     */
    moveForge(forgeVersion, installProfileJson) {
        const gameVersion = JSON.parse(installProfileJson).versionInfo.libraries[0].name.split(':')[2];
        return new Promise((resolve, reject) => {
            const from = `${this._rootDir}\\ltmp\\forgeinstaller\\${forgeVersion}\\forge-${gameVersion}-universal.jar`;
            const to = `${this._rootDir}\\libraries\\${this._getLibraryPath(JSON.parse(installProfileJson).versionInfo.libraries[0].name, '\\')}`;
            const dirname = path.dirname(to);
            fs.mkdir(dirname, { recursive: true }, (err) => { // 创建文件夹，防止报错
                if (err)
                    return reject(new Error(err));
                fs.copyFile(from, to, (err) => {
                    if (err)
                        return reject(new Error(err));
                    resolve(true);
                });
            });
        });
    }

    /**
     * 导出混合后的json
     * @param {string} installProfileJson install_profile.json文件
     */
    exportFullJson(installProfileJson) {
        installProfileJson = JSON.parse(installProfileJson);
        const libraries = installProfileJson.versionInfo.libraries;
        const parsedLibraries = [];
        for (let i = 0; i < libraries.length; i++) {
            parsedLibraries.push({
                name: libraries[i].name,
                downloads: {
                    artifact: {
                        path: this._getLibraryPath(libraries[i].name),
                        // 其它启动器通常习惯写入官方maven地址
                        url: libraries[i].url === '' ? '' : this._maven + this._getLibraryPath(libraries[i].name),
                        // sha1和size可不写
                    },
                },
            });
        }
        // 拼接libraries，forge在后，minecraft在前
        this._json.libraries = [...this._json.libraries, ...parsedLibraries];
        // 主类名使用forge主类名
        this._json.mainClsss = installProfileJson.versionInfo.mainClass;
        // 使用forge的参数
        this._json.minecraftArguments = installProfileJson.versionInfo.minecraftArguments;

        return this._json;
    }
}

export default LegacyForgeInstaller;
