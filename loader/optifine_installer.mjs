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
            validateStatus: () => true,
        });
    }

    /**
     * 下载optifine
     * @param {string} type
     * @param {string} patch
     */
    downloadOptifineAndUnzip(type, patch) {
        const dirPath = `${this._rootDir}\\ltmp\\minecraftoptifine\\${type}_${patch}`;

        return download(`${this._optiFineDownload}/${type}/${patch}`, dirPath, { filename: 'installer.jar' })
            .then(() => {
                const zip = new AdmZip(`${dirPath}\\installer.jar`);
                zip.extractAllTo(`${this._rootDir}\\ltmp\\optifineinstaller\\${type}_${patch}`);
            })
            .catch(err => Promise.reject(new Error(err)));
    }

    /**
     * 获取OptiFine LaunchWrapper版本
     * @param {string} type
     * @param {string} patch
     * @returns
     */
    _getLaunchWrapperVersion(type, patch) {
        const launchWrapperOfTXT = `${this._rootDir}\\ltmp\\optifineinstaller\\${type}_${patch}\\launchwrapper-of.txt`;

        if (fs.existsSync(launchWrapperOfTXT)) {
            return fs.readFileSync(launchWrapperOfTXT).toString().trim();
        }

        return '1.12';
    }

    /**
     * 提取launcherwrapper jar
     * @param {string} type
     * @param {string} patch
     */
    extractLaunchWrapper(type, patch) {
        const launchWrapperVersion = this._getLaunchWrapperVersion(type, patch);
        const to = `${this._rootDir}\\libraries\\optifine\\launchwrapper-of\\${launchWrapperVersion}\\launchwrapper-of-${launchWrapperVersion}.jar`;
        const from = `${this._rootDir}\\ltmp\\optifineinstaller\\${type}_${patch}\\launchwrapper-of-${launchWrapperVersion}.jar`;

        return fs.promises.mkdir(path.dirname(to), { recursive: true })
            .then(() => fs.promises.copyFile(from, to))
            .then(() => true)
            .catch(err => Promise.reject(new Error(err)));
    }

    /**
     * 执行OptiFine安装器
     * @param {string} type
     * @param {string} patch
     * @param {string} javaPath
     * @param {string} gameName
     */
    execInstaller(type, patch, javaPath, gameName) {
        const optiFineJar = `${this._rootDir}\\ltmp\\minecraftoptifine\\${type}_${patch}\\installer.jar`;
        const gameJar = `${this._rootDir}\\versions\\${gameName}\\${gameName}.jar`;
        const outputJar = `${this._rootDir}\\libraries\\optifine\\OptiFine\\${this._gameVersion}_${type}_${patch}\\OptiFine-${this._gameVersion}_${type}_${patch}.jar`;
        const command = `${javaPath} -cp "${optiFineJar}" optifine.Patcher "${gameJar}" "${optiFineJar}" "${outputJar}"`;
        const outputDirname = path.dirname(outputJar);

        return fs.promises.mkdir(outputDirname, { recursive: true })
            .then(() => new Promise((resolve, reject) => {
                exec(command, (error, stdout, stderr) => {
                    if (error)
                        return reject(new Error(error));
                    if (stderr)
                        return reject(new Error(stderr));
                    resolve(stdout);
                });
            }));
    }

    /**
     * 获取JSON差异
     * @param {string} type
     * @param {string} patch
     */
    getJson(type, patch) {
        const launchWrapperVersion = this._getLaunchWrapperVersion(type, patch);
        const isLegacyLaunchWrapper = launchWrapperVersion === '1.12';

        return {
            libraries: [
                {
                    name: isLegacyLaunchWrapper
                        ? 'net.minecraft:launchwrapper:1.12'
                        : `optifine:launchwrapper-of:${launchWrapperVersion}`,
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
