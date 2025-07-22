import { exec } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import AdmZip from 'adm-zip';
import axios from 'axios';
import download from 'download';

class OptiFineInstaller {
    constructor(rootDir, gameVersion, gameJson, mirror = true) {
        this._rootDir = rootDir;
        this._gameVersion = gameVersion;
        this._json = JSON.parse(gameJson);
        this._useMirror = mirror;
        // OptiFine 列表
        this._optiFineList = 'https://bmclapi2.bangbang93.com/optifine/';
        // OptiFine 下载地址
        this._optiFineDownload = `https://bmclapi2.bangbang93.com/optifine/${gameVersion}`;
    }

    /**
     * 获得版本的optifine列表
     */
    getOptiFineList() {
        return axios.get(this._optiFineList + this._gameVersion, {
            validateStatus: () => { return true; },
        });
    }

    /**
     * 下载optifine
     * @param {string} type
     * @param {string} patch
     */
    downloadOptifineAndUnzip(type, patch) {
        return new Promise((resolve, reject) => {
            const dirPath = `${this._rootDir}\\ltmp\\minecraftoptifine\\${type}_${patch}`;
            download(`${this._optiFineDownload}/${type}/${patch}`, dirPath, { filename: `installer.jar` }).then(() => {
                const zip = new AdmZip(`${dirPath}\\installer.jar`);
                zip.extractAllTo(`${this._rootDir}\\ltmp\\optifineinstaller\\${type}_${patch}`);

                resolve();
            }).catch((err) => {
                reject(new Error(err));
            });
        });
    }

    /**
     * 获取OptiFine LaunchWrapper版本
     * @param {string} type
     * @param {string} patch
     * @returns
     */
    _getLaunchWrapperVersion(type, patch) {
        // 检测是否存在launchwrapper-of.txt
        let launchWrapperVersion = '1.12';
        const launchWrapperOfTXT = `${this._rootDir}\\ltmp\\optifineinstaller\\${type}_${patch}\\launchwrapper-of.txt`;
        const hasLaunchWrapperOfTXT = fs.existsSync(launchWrapperOfTXT);
        if (hasLaunchWrapperOfTXT) {
            launchWrapperVersion = fs.readFileSync(launchWrapperOfTXT).toString();
        }
        return launchWrapperVersion;
    }

    /**
     * 提取launcherwrapper jar
     * @param {string} type
     * @param {string} patch
     */
    extractLaunchWrapper(type, patch) {
        return new Promise((resolve, reject) => {
            const launchWrapperVersion = this._getLaunchWrapperVersion(type, patch);
            const to = `${this._rootDir}\\libraries\\optifine\\launchwrapper-of\\${launchWrapperVersion}\\launchwrapper-of-${launchWrapperVersion}.jar`;
            const from = `${this._rootDir}\\ltmp\\optifineinstaller\\${type}_${patch}\\launchwrapper-of-${launchWrapperVersion}.jar`;
            fs.mkdir(path.dirname(to), { recursive: true }, (err) => {
                if (err)
                    return reject(new Error(err));
                fs.copyFile(from, to, (err2) => {
                    if (err2)
                        return reject(new Error(err2));
                    resolve(true);
                });
            });
        });
    }

    /**
     * 执行OptiFine安装器
     * @param {string} type
     * @param {string} patch
     * @param {string} javaPath
     * @param {string} gameName
     */
    execInstaller(type, patch, javaPath, gameName) {
        return new Promise((resolve, reject) => {
            const optiFineJar = `${this._rootDir}\\ltmp\\minecraftoptifine\\${type}_${patch}\\installer.jar`;
            const gameJar = `${this._rootDir}\\versions\\${gameName}\\${gameName}.jar`;
            const outputJar = `${this._rootDir}\\libraries\\optifine\\OptiFine\\${this._gameVersion}_${type}_${patch}\\OptiFine-${this._gameVersion}_${type}_${patch}.jar`;
            const command = `${javaPath} -cp "${optiFineJar}" optifine.Patcher "${gameJar}" "${optiFineJar}" "${outputJar}"`;
            const outputDirname = path.dirname(outputJar);
            fs.mkdir(outputDirname, { recursive: true }, (err) => {
                if (err)
                    return reject(new Error(err));
                // 执行patch
                exec(command, (error, stdout, stderr) => {
                    if (error)
                        return reject(new Error(error));
                    if (stderr)
                        return reject(new Error(stderr));
                    return resolve(stdout);
                });
            });
        });
    }

    /**
     * 获取JSON差异
     * @param {string} type
     * @param {string} patch
     */
    getJson(type, patch) {
        const launchWrapperVersion = this._getLaunchWrapperVersion();
        return {
            libraries: [
                {
                    name: launchWrapperVersion === '1.12' ? 'net.minecraft:launchwrapper:1.12' : `optifine:launchwrapper-of:${launchWrapperVersion}`,
                },
                {
                    name: `optifine:OptiFine:${this._gameVersion}_${type}_${patch}`,
                },
            ],
            mainClass: 'net.minecraft.launchwrapper.Launch',
            arguments: {
                game: [
                    '--tweakClass',
                    'optifine.OptiFineTweaker',
                ],
                jvm: [],
            },
        };
    }
}

export default OptiFineInstaller;
