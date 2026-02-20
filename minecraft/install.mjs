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
        const classifierPart = classifier ? `-${classifier}` : '';
        const pathStr = `/${groupID.split('.').join('/')}/${artifactID}/${version}/${artifactID}-${version}${classifierPart}.jar`;
        return pathStr.split('/').join(gap);
    }

    _getLibraryUrl(libraryPath) {
        if (!this._useMirror) {
            return Promise.resolve(`${this._maven}/${libraryPath}`);
        }

        return axios.head(`${this._mirrorMaven}/${libraryPath}`, { validateStatus: () => true })
            .then((res) => {
                if (res.status >= 200 && res.status < 404) {
                    return `${this._mirrorMaven}/${libraryPath}`;
                }
                return `${this._maven}/${libraryPath}`;
            })
            .catch(() => `${this._maven}/${libraryPath}`);
    }

    _downloadLibrary(url, realPath, index, total, callback) {
        download(url, path.dirname(realPath), { filename: path.basename(realPath) })
            .then(() => callback(true, index, total))
            .catch(err => callback(false, index, total, err));
    }

    /**
     * 下载支持库
     * @param {Array} libraries
     * @param {function(boolean, i, length, err?)} callback
     */
    downloadLibraries(libraries, callback) {
        libraries.forEach((library, index) => {
            const libraryPath = this._getLibraryPath(library.name);
            const realPath = `${this._rootDir}\\libraries\\${this._getLibraryPath(library.name, '\\')}`;

            this._getLibraryUrl(libraryPath)
                .then(url => this._downloadLibrary(url, realPath, index, libraries.length, callback));
        });
    }
}

export default Install;
