import axios from 'axios';
import Downloader from '../utils/downloader.mjs';
import FabricInstaller from './fabric_installer.mjs';

class QuiltInstaller {
    constructor(rootDir, gameJson, mirror = true) {
        this._rootDir = rootDir;
        this._json = JSON.parse(gameJson);
        // 因为bangbang93的quilt源维护且quilt官方源速度较快,可以不使用bangbang93的quilt源
        // 此处定义_useMirror用于确定下载fabric包时是否采用国内源
        this._useMirror = mirror;
        // 初始一个fabricInstaller对象,可复用其getLibraryDownloadURL获取fabric包下载地址
        this._fabricInstaller = new FabricInstaller(gameJson, mirror); // 传递mirror,保持一致性
        // quilt maven源
        this._quiltMaven = 'https://maven.quiltmc.org/repository/release';
        // 因为bangbang93维护,无论mirror为何都只使用quiltmc-meta的数据而非bangbang93镜像源
        this._list = 'https://meta.quiltmc.org/v3/versions';
    }

    /**
     * 获取quilt loader的列表,一般建议选用此列表中的第一个,stable表示是否为正式版
     */
    getQuiltLoaderList() {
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
    getQuiltLoaderConfigs(loaderVersion) {
        return new Promise((resolve, reject) => {
            try {
                // quilt的maven源较快,可以直接用quilt的maven源
                axios.get(`${this._quiltMaven}/org/quiltmc/quilt-loader/${loaderVersion}/quilt-loader-${loaderVersion}.json`).then((res) => {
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
     * 将quilt配置与原版配置结合,导出新的json配置
     * @param {object} quiltLoaderConfigs
     */
    exportFullJson(quiltLoaderConfigs) {
        // 原版libraries在loader上
        this._json.libraries = [...this._json.libraries, ...quiltLoaderConfigs.libraries];
        // 按照新的主类名
        this._json.mainClass = quiltLoaderConfigs.mainClass;
        return this._json;
    }

    /**
     * 获取quilt配置中,对应name的下载链接(若使用mirror则返回确定已经存在的下载链接)
     * @param {string} libraryName
     */
    getLibraryDownloadURL(libraryName) {
        const [groupID, artifactID, version, classifier] = libraryName.split(':');
        if (groupID !== 'org.quiltmc') {
            return this._fabricInstaller.getLibraryDownloadURL(libraryName); // 该函数返回的也是一个Promise
        }
        const path = `/${groupID.split('.').join('/')}/${artifactID}/${version}/${artifactID}-${version}${typeof classifier === 'string' ? `-${classifier}` : ''}.jar`;
        return new Promise((resolve) => {
            resolve(this._quiltMaven + path); // 立即返回一个promise,保持所有情况下返回数据类型的一致性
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

export default QuiltInstaller;
