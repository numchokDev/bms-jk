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

const hex = "0103300000ffff0d5d00280d0000d300d500e200d700c200bf00c300ce00d80125011300d2011a012400f700f5000000000000bb74";
const buf = Buffer.from(hex, 'hex');
console.log("Len:", buf.length);
const data = buf.slice(0, buf.length - 2);
const crcCalc = crc16Modbus(data);
const crcRecv = buf.readUInt16LE(buf.length - 2);
console.log(`Calc: 0x${crcCalc.toString(16)}, Recv: 0x${crcRecv.toString(16)}, Match: ${crcCalc === crcRecv}`);
