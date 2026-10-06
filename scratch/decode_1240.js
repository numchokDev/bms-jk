const hex = "0103300000ffff0d5b00290d0000d300d500e200d700c200bf00c300ce00da0125011300d2011a012400e700f5000000000000330d";
const buf = Buffer.from(hex, 'hex');
const data = buf.slice(3, 3 + 48);
const regs = [];
for (let i = 0; i < data.length; i += 2) {
  regs.push(data.readUInt16BE(i));
}

console.log("Total registers in 0x1240:", regs.length);
regs.forEach((r, i) => {
  console.log(`statRegs[${i}] (0x${(0x1240 + i).toString(16)}): ${r} (0x${r.toString(16)}) -> /1000 = ${(r/1000).toFixed(3)} mΩ`);
});
