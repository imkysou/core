import fs from 'node:fs';
import path from 'node:path';
import AdmZip from 'adm-zip';
import axios from 'axios';
import download from 'download';
import { execa } from 'execa';
import lzma from 'lzma-native';

class ForgeInstaller {
    constructor(rootDir, gameJson, versionJar, mirror = true) {
        this._rootDir = rootDir;
        this._json = JSON.parse(gameJson);
        this._versionJar = versionJar;
        this._useMirrror = mirror;
        // bangbang93 forge列表 后需要加游戏版本号
        this._forgeList = 'https://bmclapi2.bangbang93.com/forge/minecraft/';
        // bangbang93 forge下载地址
        this._mirrorForgeDownload = 'https://bmclapi2.bangbang93.com/forge/download';
        // bangbang93 maven
        this._mirrorMaven = 'https://bmclapi2.bangbang93.com/maven';
        // 官方 maven
        this._forgeMaven = 'https://maven.minecraftforge.net';
        // mojang piston-data bangbang93镜像源域名
        this._mirrorPistonData = 'bmclapi2.bangbang93.com';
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
        const requestPath = this._useMirrror
            ? `${this._mirrorForgeDownload}?mcversion=${gameVersion}&version=${forgeVersion}&category=installer&format=jar`
            : `https://maven.minecraftforge.net/net/minecraftforge/forge/${gameVersion}-${forgeVersion}/forge-${gameVersion}-${forgeVersion}-installer.jar`;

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
     * 获取依赖库数组
     * @param {string} versionJson version.json文件
     * @param {string} installProfileJson install_profile.json文件
     */
    _getLibraries(versionJson, installProfileJson) {
        const versionData = JSON.parse(versionJson);
        const installProfileData = JSON.parse(installProfileJson);
        return [...versionData.libraries, ...installProfileData.libraries];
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

    /**
     * 获取依赖库镜像地址
     * @param {string} name 默认给出的下载url
     */
    _getLibraryDownloadUrl(name) {
        const path = this._getLibraryPath(name);

        if (!this._useMirrror) {
            return Promise.resolve(this._forgeMaven + path);
        }

        return axios.head(this._mirrorMaven + path, { validateStatus: () => true })
            .then((res) => {
                if (res.status >= 200 && res.status < 300) {
                    return this._mirrorMaven + path;
                }
                return this._forgeMaven + path;
            })
            .catch(() => this._forgeMaven + path);
    }

    /**
     * 下载Forge依赖
     * @param {string} versionJson version.json文件
     * @param {string} installProfileJson install_profile.json文件
     * @param {function(i, state)} callback  回调函数
     */
    downloadLibraries(versionJson, installProfileJson, callback = () => {}) {
        const libraries = this._getLibraries(versionJson, installProfileJson);

        libraries.forEach((library, index) => {
            if (!library.downloads?.artifact?.url) {
                return;
            }

            const libraryPath = `${this._rootDir}\\libraries\\${this._getLibraryPath(library.name, '\\')}`;

            fs.access(libraryPath, (err) => {
                if (!err)
                    return;

                this._getLibraryDownloadUrl(library.name)
                    .then((url) => {
                        const targetDir = `${this._rootDir}\\libraries\\${path.join(this._getLibraryPath(library.name, '\\'), '../')}`;
                        return download(url, targetDir);
                    })
                    .then(() => callback(index, true))
                    .catch(() => callback(index, false));
            });
        });
    }

    /**
     * 获取processors主类名
     * @param {*} manifest manifest文件内容
     */
    _getMainClass(manifest) {
        const lines = manifest.split('\n');
        for (const line of lines) {
            const [key, value] = line.replace(' ', '').split(':');
            if (key === 'Main-Class') {
                return value;
            }
        }
    }

    /**
     * 替换模板字符串
     * @param {string} s 模板字符串
     * @param {string} forgeVersion Forge版本
     */
    _replaceString(s, forgeVersion, installProfileJson) {
        const installProfileData = JSON.parse(installProfileJson);
        let replacedString = s
            .split('{MINECRAFT_JAR}')
            .join(this._versionJar)
            .split('{BINPATCH}')
            .join(`"${this._rootDir}\\ltmp\\forgeinstaller\\${forgeVersion}\\data\\client.lzma"`)
            .split('{INSTALLER}')
            .join(`"${this._rootDir}\\ltmp\\minecraftforge\\${forgeVersion}\\installer.jar"`)
            .split('{SIDE}')
            .join('client')
            .split('{ROOT}')
            .join(this._rootDir.split('\\').join('/'));

        Object.entries(installProfileData.data).forEach(([key, value]) => {
            replacedString = replacedString.split(`{${key}}`).join(value.client);
        });

        const parts = replacedString.split(' ');
        const processedParts = parts.map((part) => {
            if (part.startsWith('[') && part.endsWith(']')) {
                const libraryName = part.replace('[', '').replace(']', '');
                return `"${this._rootDir}\\libraries\\${this._getLibraryPath(libraryName, '\\')}"`;
            }
            return part;
        });

        return processedParts.join(' ');
    }

    /**
     * 下载MOJMAP，主要用于替换掉processor中下载MOJMAP的步骤，提升速度
     * @param {string} installProfileJson install_profile.json的文件内容
     */
    _downloadMOJMAP(installProfileJson) {
        // 获取原版mojmap下载地址
        let mojmapUrl = this._json.downloads.client_mappings.url;

        if (this._useMirrror) {
            const urlParts = mojmapUrl.split('/');
            urlParts[2] = this._mirrorPistonData;
            mojmapUrl = urlParts.join('/');
        }

        const installProfileData = JSON.parse(installProfileJson);
        const libraryName = installProfileData.data.MOJMAPS.client.replace('[', '').replace(']', '');
        const downloadTo = `${this._rootDir}\\libraries\\${this._getLibraryPath(libraryName, '\\')}`;
        const dirname = path.dirname(downloadTo);
        const filename = path.basename(downloadTo);

        return download(mojmapUrl, dirname, { filename });
    }

    /**
     * 提取LZMA
     * @param {string} forgeVersion Forge版本
     */
    extractLZMA(forgeVersion, installProfileJson) {
        return new Promise((resolve, reject) => {
            const lazmFrom = `${this._rootDir}\\ltmp\\forgeinstaller\\${forgeVersion}\\data\\server.lzma`;
            const installProfileData = JSON.parse(installProfileJson);
            const libraryName = installProfileData.data.PATCHED.client.replace('[', '').replace(']', '');
            const lazmTo = `${this._rootDir}\\libraries\\${this._getLibraryPath(libraryName, '\\')}`;

            fs.access(lazmFrom, (err) => {
                if (err)
                    return reject(new Error('Cannot find lazm-client.'));

                fs.mkdir(path.dirname(lazmTo), { recursive: true }, (err) => {
                    if (err)
                        return reject(err);

                    const decoder = lzma.createDecompressor();
                    const input = fs.createReadStream(lazmFrom);
                    const output = fs.createWriteStream(lazmTo);

                    input.pipe(decoder).pipe(output);

                    output.on('finish', resolve);
                    output.on('error', reject);
                });
            });
        });
    }

    /**
     * 执行Processor
     * @param {string} javaPath Java路径
     * @param {string} forgeVersion Forge版本
     * @param {string} installProfileJson install_profile.json文件内容
     * @param {function(state, step, stepCount, message?)} callback 回调函数，通过此函数返回日志和进度
     */
    execProcessor(javaPath, forgeVersion, installProfileJson, callback = () => {}) {
        const installProfileData = JSON.parse(installProfileJson);
        const processors = installProfileData.processors;

        processors.forEach((processor, step) => {
            callback('start', step, processors.length);

            if (processor.sides && !processor.sides.includes('client')) {
                callback('end', step, processors.length);
                return;
            }

            if (processor.args.includes('DOWNLOAD_MOJMAPS')) {
                this._downloadMOJMAP(installProfileJson)
                    .then(() => callback('end', step, processors.length, 'DOWNLOAD_MOJMAPS'))
                    .catch(() => callback('exec-error', step, processors.length, 'DOWNLOAD_MOJMAPS'));
                return;
            }

            const classpath = processor.classpath
                .map(lib => `${this._rootDir}\\libraries\\${this._getLibraryPath(lib, '\\')}`)
                .join(';');

            const processorPath = `${this._rootDir}\\libraries\\${this._getLibraryPath(processor.jar, '\\')}`;

            const processorZip = new AdmZip(processorPath);
            const manifest = processorZip.readFile('META-INF/MANIFEST.MF').toString('utf8');
            const mainclass = this._getMainClass(manifest);

            const args = this._replaceString(processor.args.join(' '), forgeVersion, installProfileJson);
            const command = `"${javaPath}" -cp "${processorPath};${classpath}" ${mainclass} ${args}`;

            const child = execa(command, { shell: true });

            child.stdout.on('data', (data) => {
                callback('message', step, processors.length, data.toString());
            });

            child.stderr.on('data', (data) => {
                callback('exec-error', step, processors.length, data.toString());
            });

            child.then((e) => {
                callback('exit', step, processors.length, e);
            }).catch((err) => {
                callback('exec-fail', step, processors.length, err.toString());
            });
        });
    }

    /**
     * 导出完整的JSON
     * @param {string} forgeVersionJson VersionJson文件
     */
    exportFullJson(forgeVersionJson) {
        const forgeVersionData = JSON.parse(forgeVersionJson);
        this._json.libraries = [...this._json.libraries, ...forgeVersionData.libraries];
        this._json.mainClass = forgeVersionData.mainClass;
        this._json.arguments.game = [...this._json.arguments.game, ...forgeVersionData.arguments.game];
        this._json.arguments.jvm = [...this._json.arguments.jvm, ...forgeVersionData.arguments.jvm];
        return this._json;
    }
}

export default ForgeInstaller;
