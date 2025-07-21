import fs from 'node:fs';
import path from 'node:path';
import AdmZip from 'adm-zip';
import axios from 'axios';
import download from 'download';
import { execa } from 'execa';
import lzma from 'lzma-native';

class NeoForgeInstaller {
    constructor(rootDir, gameJson, versionJar, mirror = true) {
        this._rootDir = rootDir;
        this._json = JSON.parse(gameJson);
        this._versionJar = versionJar;
        this._useMirrror = mirror;
        // bangbang93 neoforge列表 后需要加游戏版本号
        this._neoForgeList = 'https://bmclapi2.bangbang93.com/neoforge/list/';
        // bangbang93 forge下载地址
        this._mirrorForgeDownload = 'https://bmclapi2.bangbang93.com/forge/download';
        // bangbang93 maven
        this._mirrorMaven = 'https://bmclapi2.bangbang93.com/maven';
        // 官方 maven
        this._neoForgeMaven = 'https://maven.neoforged.net/releases';
        // mojang piston-data bangbang93镜像源域名
        this._mirrorPistonData = 'bmclapi2.bangbang93.com';
    }

    /**
     * 根据版本获取Forge列表
     * @param {string} gameVersion Minecraft游戏版本
     */
    getneoForgeVersionList(gameVersion) {
        // 由于官方源只能硬解ad，此处无论是国内国外都使用bangbang93获取forge列表
        return axios.get(this._neoForgeList + gameVersion, {
            validateStatus: () => { return true; },
        });
    }

    /**
     * 下载forge并解压
     * @param {*} neoForgeVersion Forge版本
     */
    downloadForgeAndUnzip(neoForgeVersion) {
        const requestPath = this._useMirrror ? `${this._neoForgeMaven}/net/neoforged/neoforge/${neoForgeVersion}/neoforge-${neoForgeVersion}-installer.jar` : `${this._mirrorMaven}/net/neoforged/neoforge/${neoForgeVersion}/neoforge-${neoForgeVersion}-installer.jar`;
        download(requestPath, `${this._rootDir}\\ltmp\\minecraftneoforge\\${neoForgeVersion}`, { filename: 'installer.jar' }).then(() => {
            const filePath = `${this._rootDir}\\ltmp\\minecraftneoforge\\${neoForgeVersion}\\installer.jar`;
            // 解压forge安装包
            const zip = new AdmZip(filePath);
            zip.extractAllTo(`${this._rootDir}\\ltmp\\neoforgeinstaller\\${neoForgeVersion}`, true);

            return `${this._rootDir}\\ltmp\\neoforgeinstaller\\${neoForgeVersion}`;
        });
    }

    /**
     * 获取依赖库数组
     * @param {string} versionJson version.json文件
     * @param {string} installProfileJson install_profile.json文件
     */
    _getLibraries(versionJson, installProfileJson) {
        versionJson = JSON.parse(versionJson);
        installProfileJson = JSON.parse(installProfileJson);
        return [...versionJson.libraries, ...installProfileJson.libraries];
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
            let [groupID, artifactID, version, classifier] = name.split(':');
            const format = name.split('@')[1];
            version = typeof classifier === 'undefined' ? version.split('@')[0] : version;
            if (typeof classifier !== 'undefined')
                classifier = classifier.split('@')[0];
            path = `${gap === '\\' ? '' : '/'}${groupID.split('.').join('/')}/${artifactID}/${version}/${artifactID}-${version}${typeof classifier === 'undefined' ? '' : `-${classifier}`}.${format}`;
        }
        return path.split('/').join(gap);
    }

    /**
     * 获取依赖库镜像地址
     * @param {string} name 默认给出的下载url
     */
    _getLibraryDownloadUrl(name) {
        return new Promise((resolve) => {
            const path = this._getLibraryPath(name);
            // 部分com.mojang的文件在bangbang93下载较慢，在loader的maven中404，故直接走官方下载
            if (name.startsWith('com.mojang:')) {
                resolve(`https://libraries.minecraft.net${path}`);
            }
            if (this._useMirrror) {
                // 检测是否存在，不存在则返回官方源maven
                axios.head(this._mirrorMaven + path, {
                    validateStatus: () => { return true; },
                }).then((res) => {
                    // 2025/7/21 河南联通 报告下载com.mojang的logging 1.1.1时出现异常403错误，此处将403也视为成功
                    if (res.status >= 200 && res.status < 404) {
                        // 文件存在，返回镜像地址
                        resolve(this._mirrorMaven + path);
                    } else {
                        // 文件不存在
                        resolve(this._neoForgeMaven + path);
                    }
                }).catch(() => {
                    // 发生报错，依然返回原地址
                    resolve(this._neoForgeMaven + path);
                });
            } else {
                resolve(this._neoForgeMaven + path);
            }
        });
    }

    /**
     * 下载Forge依赖
     * @param {string} versionJson version.json文件
     * @param {string} installProfileJson install_profile.json文件
     * @param {function(i, state)} callback  回调函数
     */
    downloadLibraries(versionJson, installProfileJson, callback = () => { }) {
        const libraries = this._getLibraries(versionJson, installProfileJson);
        for (let i = 0; i < libraries.length; i++) {
            if (libraries[i].downloads.artifact.url === '')
                continue; // url为空的可以直接跳过
            // 检测依赖是否已下载
            fs.access(`${this._rootDir}\\libraries\\${this._getLibraryPath(libraries[i].name, '\\')}`, (err) => {
                if (err) { // 文件不存在
                    this._getLibraryDownloadUrl(libraries[i].name).then((url) => { // 尝试获取新的url
                        // 同时下载多个文件，为避免资源紧张和下载时间变长采用单线程下载。
                        download(url, `${this._rootDir}\\libraries\\${path.dirname(this._getLibraryPath(libraries[i].name, '\\'))}`, { filename: path.basename(this._getLibraryPath(libraries[i].name, '\\')) }).then(() => {
                            callback(i, true, url);
                        }).catch(() => {
                            callback(i, false, url);
                        });
                    });
                }
            });
        }
    }

    /**
     * 获取processors主类名
     * @param {*} manifest manifest文件内容
     */
    _getMainClass(manifest) {
        const lines = manifest.split('\n');
        for (let i = 0; i < lines.length; i++) {
            const [key, value] = lines[i].replace(' ', '').split(':');
            if (key === 'Main-Class') {
                return value;
            }
        }
    }

    /**
     * 替换模板字符串
     * @param {string} s 模板字符串
     * @param {string} neoForgeVersion Forge版本
     */
    _replaceString(s, neoForgeVersion, installProfileJson) {
        installProfileJson = JSON.parse(installProfileJson);
        let replacedString = s.split('{MINECRAFT_JAR}').join(this._versionJar);
        replacedString = replacedString.split('{BINPATCH}').join(`"${this._rootDir}\\ltmp\\neoforgeinstaller\\${neoForgeVersion}\\data\\client.lzma"`);
        replacedString = replacedString.split('{INSTALLER}').join(`"${this._rootDir}\\ltmp\\minecraftneoforge\\${neoForgeVersion}\\installer.jar"`);
        replacedString = replacedString.split('{SIDE}').join('client');
        replacedString = replacedString.split('{ROOT}').join(this._rootDir.split('\\').join('/'));
        Object.keys(installProfileJson.data).forEach((key) => {
            replacedString = replacedString.split(`{${key}}`).join(installProfileJson.data[key].client);
        });
        replacedString = replacedString.split(' ');
        for (let i = 0; i < replacedString.length; i++) {
            if (replacedString[i].startsWith('[') && replacedString[i].endsWith(']')) {
                replacedString[i] = `"${this._rootDir}\\libraries\\${this._getLibraryPath(replacedString[i].replace('[', '').replace(']', ''), '\\')}"`;
            }
        }
        return replacedString.join(' ');
    }

    /**
     * 下载MOJMAP，主要用于替换掉processor中下载MOJMAP的步骤，提升速度
     * @param {string} installProfileJson install_profile.json的文件内容
     */
    _downloadMOJMAP(installProfileJson) {
        // 获取原版mojmap下载地址
        let mojmapUrl = this._json.downloads.client_mappings.url;
        if (this._useMirror) {
            // 从第三个"/"前全部替换
            mojmapUrl = mojmapUrl.split('/');
            mojmapUrl[2] = this._mirrorPistonData; // 将原本是mojang的域名位置改为镜像源
            mojmapUrl = mojmapUrl.join('/'); // 复原
        }
        // 设置被下载到的地址
        const downloadTo = `${this._rootDir}\\libraries\\${this._getLibraryPath(JSON.parse(installProfileJson).data.MOJMAPS.client.replace('[', '').replace(']', ''), '\\')}`;
        const dirname = path.dirname(downloadTo);
        const filename = path.basename(downloadTo);
        return download(mojmapUrl, dirname, { filename }); // 直接返回Promise
    }

    /**
     * 提取LZMA
     * @param {string} neoForgeVersion Forge版本
     */
    extractLZMA(neoForgeVersion, installProfileJson) {
        return new Promise((resolve, reject) => {
            const lazmFrom = `${this._rootDir}\\ltmp\\neoforgeinstaller\\${neoForgeVersion}\\data\\server.lzma`;
            const lazmTo = `${this._rootDir}\\libraries\\${this._getLibraryPath(JSON.parse(installProfileJson).data.PATCHED.client.replace('[', '').replace(']', ''), '\\')}`;
            // 检测lzma-client文件是否存在
            fs.access(lazmFrom, (err) => {
                if (err)
                    return reject(new Error('Cannot find lazm-client.'));
                // 先创建文件夹，防止报错
                fs.mkdir(path.dirname(lazmTo), { recursive: true }, (err) => {
                    if (err)
                        return reject(err);
                    // 解压lzma文件
                    const decoder = lzma.createDecompressor();
                    const input = fs.createReadStream(lazmFrom);
                    const output = fs.createWriteStream(lazmTo);
                    input.pipe(decoder).pipe(output);
                    output.on('finish', () => {
                        resolve();
                    });
                    output.on('error', (err) => {
                        reject(err);
                    });
                });
            });
        });
    }

    /**
     * 执行Processor
     * @param {string} javaPath Java路径
     * @param {string} neoForgeVersion Forge版本
     * @param {string} installProfileJson install_profile.json文件内容
     * @param {function(state, step, stepCount, message?)} callback 回调函数，通过此函数返回日志和进度
     */
    execProcessor(javaPath, neoForgeVersion, installProfileJson, callback = () => { }) {
        const processors = JSON.parse(installProfileJson).processors;
        for (let _step = 0; _step < processors.length; _step++) {
            // 先callback开始
            callback('start', _step, processors.length); // 分别提示start 当前进度 总进度
            const processor = processors[_step];
            // 检测是否为客户端需要执行的processor
            if (typeof processor.sides === 'object' && !processor.sides.includes('client')) {
                callback('end', _step, processors.length);
                continue;
            }
            // 检测是否为DOWNLOAD_MOJMAPS，如果是，则调用_downloadMOJMAPS
            if (processor.args.includes('DOWNLOAD_MOJMAPS')) {
                this._downloadMOJMAP(installProfileJson).then(() => {
                    callback('end', _step, processors.length, 'DOWNLOAD_MOJMAPS');
                }).catch(() => {
                    callback('exec-error', _step, processors.length, 'DOWNLOAD_MOJMAPS');
                });
                continue;
            }
            let classpath = [];
            // 获取实际classpath
            for (let i = 0; i < processor.classpath.length; i++) {
                classpath.push(`${this._rootDir}\\libraries\\${this._getLibraryPath(processor.classpath[i], '\\')}`);
            }
            classpath = `${classpath.join(';')}`; // 转化为"x;y"格式的字符串
            const processorPath = `${this._rootDir}\\libraries\\${this._getLibraryPath(processor.jar, '\\')}`;
            // 读取processor获得主类名
            const processorZip = new AdmZip(processorPath);
            const manifest = processorZip.readFile('META-INF/MANIFEST.MF').toString('utf8');
            const mainclass = this._getMainClass(manifest);
            const args = this._replaceString(processor.args.join(' '), neoForgeVersion, installProfileJson, processor);
            const command = `"${javaPath}" -cp "${processorPath};${classpath}" ${mainclass} ${args}`;

            const child = execa(command, { shell: true });
            child.stdout.on('data', (data) => {
                callback('message', _step, processors.length, data.toString());
            });
            child.stderr.on('data', (data) => {
                callback('exec-error', _step, processors.length, data.toString());
            });
            child.then((e) => {
                callback('exit', _step, processors.length, e);
            }).catch((err) => {
                callback('exec-fail', _step, processors.length, err.toString());
            });
        }
    }

    /**
     * 导出完整的JSON
     * @param {string} neoForgeVersionJson VersionJson文件
     */
    exportFullJson(neoForgeVersionJson) {
        neoForgeVersionJson = JSON.parse(neoForgeVersionJson);
        this._json.libraries = [...this._json.libraries, ...neoForgeVersionJson.libraries];
        this._json.mainClass = neoForgeVersionJson.mainClass;
        this._json.arguments.game = [...this._json.arguments.game, ...neoForgeVersionJson.arguments.game];
        this._json.arguments.jvm = [...this._json.arguments.jvm, ...neoForgeVersionJson.arguments.jvm];
        return this._json;
    }
}

export default NeoForgeInstaller;
