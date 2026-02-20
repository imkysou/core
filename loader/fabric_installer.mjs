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
        return axios.get(this._list)
            .then(res => res.data.loader)
            .catch(err => Promise.reject(new Error(err)));
    }

    /**
     * 获取fabric loader的配置,可使用exportFullJson与原版json结合
     * @param {string} loaderVersion
     */
    getFabricLoaderConfigs(loaderVersion) {
        return axios.get(`${this._fabricMaven}/net/fabricmc/fabric-loader/${loaderVersion}/fabric-loader-${loaderVersion}.json`)
            .then(res => ({
                libraries: [...res.data.libraries.common, ...res.data.libraries.client],
                mainClass: res.data.mainClass.client,
            }))
            .catch(err => Promise.reject(new Error(err)));
    }

    /**
     * 将fabric配置与原版配置结合,导出新的json配置
     * @param {object} fabricLoaderConfigs
     */
    exportFullJson(fabricLoaderConfigs) {
        this._json.libraries = [...this._json.libraries, ...fabricLoaderConfigs.libraries];
        this._json.mainClass = fabricLoaderConfigs.mainClass;
        return this._json;
    }

    /**
     * 获取fabric配置中,对应name的下载链接(若使用mirror则返回确定已经存在的下载链接)
     * @param {string} libraryName
     */
    getLibraryDownloadURL(libraryName) {
        const [groupID, artifactID, version, classifier] = libraryName.split(':');
        const fileName = `${artifactID}-${version}${classifier ? `-${classifier}` : ''}.jar`;
        const path = `/${groupID.replace(/\./g, '/')}/${artifactID}/${version}/${fileName}`;

        const getMirrorUrl = () => {
            if (groupID === 'net.fabricmc')
                return this._fabricSpecialMaven + path;
            return this._commonMaven + path;
        };

        if (!this._useMirror) {
            return Promise.resolve(this._fabricMaven + path);
        }

        return axios.head(getMirrorUrl(), { validateStatus: () => true })
            .then((res) => {
                if (res.status >= 200 && res.status < 300) {
                    return getMirrorUrl();
                }
                return this._fabricMaven + path;
            })
            .catch(() => this._fabricMaven + path);
    }

    /**
     * 下载支持库到本地
     * @param {object} loaderConfigs 加载器配置文件（无需事先设置mirror源）
     * @param {function(i, msg, state)} callback 第一项为数量，第二项为数据（成功为文件地址失败为错误信息），第三项为布尔状态
     */
    downloadLibraries(loaderConfigs, callback = () => {}) {
        const downloadTasks = loaderConfigs.libraries.map((library, index) => {
            return this.getLibraryDownloadURL(library.name)
                .then((downloadUrl) => {
                    const [groupID, artifactID, version, classifier] = library.name.split(':');
                    const fileName = `${artifactID}-${version}${classifier ? `-${classifier}` : ''}.jar`;
                    const filePath = `${this._rootDir}\\libraries\\${groupID.split('.').join('\\')}\\${artifactID}\\${version}\\${fileName}`;

                    const downloader = new Downloader(downloadUrl, 3, filePath, { maxRetries: 3 });
                    return downloader.download()
                        .then(filePath => ({ index, result: filePath, success: true }))
                        .catch(error => ({ index, result: error, success: false }));
                })
                .catch(error => ({ index, result: error, success: false }));
        });

        downloadTasks.forEach((task) => {
            task.then(({ index, result, success }) => {
                callback(index, result, success);
            });
        });
    }
}

export default FabricInstaller;
