function crc16Modbus(buffer) {
  let crc = 0xFFFF;
  for (let i = 0; i < buffer.length; i++) {
    crc ^= buffer[i];
    for (let j = 0; j < 8; j++) {
      if (crc & 0x0001) crc = (crc >> 1) ^ 0xA001;
      else crc >>= 1;
    }
  }
  return crc;
}

const hex = "0103300000ffff0d5b00290d0000d300d500e200d700c200bf00c300ce00da0125011300d2011a012400e700f5000000000000330d";
const buf = Buffer.from(hex, 'hex');

for (let start = 0; start < 5; start++) {
  for (let end = buf.length; end >= buf.length - 5; end--) {
    const sub = buf.slice(start, end - 2);
    if (sub.length < 5) continue;
    const calc = crc16Modbus(sub);
    const recv = buf.readUInt16LE(end - 2);
    if (calc === recv) {
      console.log(`Found CRC match! start=${start}, end=${end}, len=${end-start}`);
    }
  }
}
console.log("Search finished.");
