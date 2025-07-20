import axios from 'axios';
import Downloader from '../utils/downloader.mjs';

class FabricInstaller {
    constructor(rootDir, gameJson, mirror = true) {
        this._rootDir = rootDir;
        this._json = JSON.parse(gameJson);
        this._useMirror = mirror;
        // 官方maven源,若不使用maven则从此下载maven
        this._fabricMaven = 'https://maven.fabricmc.net';
        // 此处定义一个commonMaven,并实际指向阿里云公共maven,因阿里云速度快可用于下载部分工具类library
        this._commonMaven = 'https://maven.aliyun.com/repository/public';
        // 此处定义一个fabricSpecialMaven,并实际指向bangbang93 maven,因bangbang93内容较全可用于下载groupID为net.fabricmc的library
        this._fabricSpecialMaven = 'https://bmclapi2.bangbang93.com/maven';
        // 若使用mirror则返回bangbang93的cdn地址,部分情况下bangbang93较官方清单更新会较慢
        this._list = mirror ? 'https://bmclapi2.bangbang93.com/fabric-meta/v2/versions' : 'https://meta.fabricmc.net/v2/versions';
    }

    /**
     * 获取fabric loader的列表,一般建议选用此列表中的第一个,stable表示是否为正式版
     */
    getFabricLoaderList() {
        return new Promise((resolve, reject) => {
            try {
                axios.get(this._list).then((res) => {
                    resolve(res.data.loader);
                }).catch((err) => {
                    reject(new Error(err));
                });
            } catch (err) {
                reject(new Error(err));
            }
        });
    }

    /**
     * 获取fabric loader的配置,可使用exportFullJson与原版json结合
     * @param {string} loaderVersion
     */
    getFabricLoaderConfigs(loaderVersion) {
        return new Promise((resolve, reject) => {
            try {
                // 国内几乎所有maven源都不提供json地址,暂时用官方源,后续可进行定制更改.
                axios.get(`${this._fabricMaven}/net/fabricmc/fabric-loader/${loaderVersion}/fabric-loader-${loaderVersion}.json`).then((res) => {
                    resolve({
                        libraries: [...res.data.libraries.common, ...res.data.libraries.client],
                        mainClass: res.data.mainClass.client,
                    });
                }).then((err) => {
                    reject(new Error(err));
                });
            } catch (err) {
                reject(new Error(err));
            }
        });
    }

    /**
     * 将fabric配置与原版配置结合,导出新的json配置
     * @param {object} fabricLoaderConfigs
     */
    exportFullJson(fabricLoaderConfigs) {
        // 原版libraries在loader上
        this._json.libraries = [...this._json.libraries, ...fabricLoaderConfigs.libraries];
        // 按照新的主类名
        this._json.mainClass = fabricLoaderConfigs.mainClass;
        return this._json;
    }

    /**
     * 获取fabric配置中,对应name的下载链接(若使用mirror则返回确定已经存在的下载链接)
     * @param {string} libraryName
     */
    getLibraryDownloadURL(libraryName) {
        const [groupID, artifactID, version, classifier] = libraryName.split(':');
        const path = `/${groupID.split('.').join('/')}/${artifactID}/${version}/${artifactID}-${version}${typeof classifier === 'string' ? `-${classifier}` : ''}.jar`;
        let mirror = this._commonMaven; // 默认使用公共镜像maven地址
        if (groupID === 'net.fabricmc')
            mirror = this._fabricSpecialMaven; // groupID为fabric时使用bangbang93地址
        return new Promise((resolve, reject) => {
            if (this._useMirror) { // 仅在使用镜像时检测是否可用mirror
                // 检测在mirrorMaven中是否存在
                axios.head(mirror + path, {
                    validateStatus: () => { return true; }, // 避免axios因状态码而退出程序
                }).then((res) => {
                    if (res.status >= 200 && res.status < 300) {
                        // 文件存在，返回镜像地址
                        resolve(mirror + path);
                    } else {
                        // 文件不存在，返回fabric官方地址
                        resolve(this._fabricMaven + path);
                    }
                }).then((err) => {
                    reject(new Error(err));
                });
            } else { // 未备案时不使用mirror,直接返回fabric官方地址
                resolve(this._fabricMaven + path);
            }
        });
    }

    /**
     * 下载支持库到本地
     * @param {object} loaderConfigs 加载器配置文件（无需事先设置mirror源）
     * @param {function(i, msg, state)} callback 第一项为数量，第二项为数据（成功为文件地址失败为错误信息），第三项为布尔状态
     */
    downloadLibraries(loaderConfigs, callback = () => { }) {
        for (let i = 0; i < loaderConfigs.libraries.length; i++) {
            const [groupID, artifactID, version, classifier] = loaderConfigs.libraries[i].name.split(':');
            this.getLibraryDownloadURL(loaderConfigs.libraries[i].name).then((downloadUrl) => {
                const downloader = new Downloader(downloadUrl, 3, `${this._rootDir}\\libraries\\${groupID.split('.').join('\\')}\\${artifactID}\\${version}\\${artifactID}-${version}${typeof classifier === 'string' ? `-${classifier}` : ''}.jar`, {
                    maxRetries: 3,
                });
                downloader.download().then((filePath) => {
                    callback(i, filePath, true);
                }).catch((error) => {
                    callback(i, error, false);
                });
            }).catch((error) => {
                callback(i, error, false);
            });
        }
    }
}

export default FabricInstaller;
