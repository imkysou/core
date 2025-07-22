import path from 'node:path';
import axios from 'axios';
import download from 'download';

class Install {
    constructor(rootDir, mirror = true) {
        this._rootDir = rootDir;
        this._useMirror = mirror;

        // mojang官方下载
        this._maven = 'https://libraries.minecraft.net';
        // bmclapi镜像下载
        this._mirrorMaven = 'https://bmclapi2.bangbang93.com/maven';
    }

    /**
     * 获取Library路径
     * @param {string} name
     * @param {string} gap 路径分隔符
     */
    _getLibraryPath(name, gap = '/') {
        const [groupID, artifactID, version, classifier] = name.split(':');
        const path = `/${groupID.split('.').join('/')}/${artifactID}/${version}/${artifactID}-${version}${typeof classifier === 'undefined' ? '' : classifier}.jar`;
        return path.split('/').join(gap);
    }

    /**
     * 下载支持库
     * @param {Array} libraries
     * @param {function(boolean, i, length, err?)} callback
     */
    downloadLibraries(libraries, callback) {
        for (let i = 0; i < libraries.length; i++) {
            const libraryPath = this._getLibraryPath(libraries[i].name);
            const realPath = `${this._rootDir}\\libraries\\${this._getLibraryPath(libraries[i].name, '\\')}`;
            if (this._useMirror) {
                let url = `${this._mirrorMaven}/${libraryPath}`;
                axios.head(url, {
                    validateStatus: () => { return true; },
                }).then((res) => {
                    if (res.status >= 200 && res.status < 404) {
                        url = `${this._mirrorMaven}/${libraryPath}`;
                    } else {
                        url = `${this._maven}/${libraryPath}`;
                    }

                    // bmclapi部分情况下发现不支持多线程,采用并发单线程下载
                    download(url, path.dirname(realPath), { filename: path.basename(realPath) }).then(() => {
                        callback(true, i, libraries.length);
                    }).catch((err) => {
                        callback(false, i, libraries.length, err);
                    });
                });
            } else {
                download(`${this._maven}/${libraryPath}`, path.dirname(realPath), { filename: path.basename(realPath) }).then(() => {
                    callback(true, i, libraries.length);
                }).catch((err) => {
                    callback(false, i, libraries.length, err);
                });
            }
        }
    }
}

export default Install;
