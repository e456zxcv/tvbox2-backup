// 把打包出来的 exe 内嵌图标换成 src/assets/icon.ico
// 用法：node tools/set_icon.js "dist\TVBox2\TVBox 2.exe"
const fs = require('fs');
const path = require('path');
const { NtExecutable, NtExecutableResource, Resource, Data } = require('resedit');

const exePath = process.argv[2];
const icoPath = path.join(__dirname, '..', 'src', 'assets', 'icon.ico');
if (!exePath) { console.error('缺少 exe 路径'); process.exit(1); }

const exe = NtExecutable.from(fs.readFileSync(exePath), { ignoreCert: true });
const res = NtExecutableResource.from(exe);
const iconFile = Data.IconFile.from(fs.readFileSync(icoPath));

// 1 = 程序图标组（Windows 资源里通常是 ID 1），语言 1033（英文）和 2052（简中）都写一遍
const langs = [1033, 2052];
for (const lang of langs) {
  Resource.IconGroupEntry.replaceIconsForResource(res.entries, 1, lang, iconFile.icons.map((i) => i.data));
}
res.outputResource(exe);
fs.writeFileSync(exePath, Buffer.from(exe.generate()));
console.log('icon replaced:', exePath);