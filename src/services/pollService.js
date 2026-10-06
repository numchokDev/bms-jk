const { state, getCurrentState } = require('../state');
const { sendModbusRequest, regsToInt32, modbusTemp } = require('./modbus');
const { broadcast } = require('../controllers/wsController');
const dbService = require('./dbService');
const config = require('../config');

const delay = (ms) => new Promise(resolve => setTimeout(resolve, ms));

async function pollBmsModbus() {
  if (!state.serialConn || !state.serialConn.isOpen) return;

  try {
    // 1. Read cell voltages: 0x1200 x 16 regs (สำหรับแบตเตอรี่ 16 เซลล์)
    const cellRegs = await sendModbusRequest(0x1200, 16);
    await delay(150);

    // 2. Read pack stats & wire resistances: 0x1240 x 21 regs (Cell 1..16 at statRegs[5..20])
    const statRegs = await sendModbusRequest(0x1240, 21, 2);
    await delay(150);

    // 3. Real-time telemetry: 0x1290 x 20 regs (V, A, W, SOC, NTC0, NTC1, Cap, Cycles)
    const rtRegs2 = await sendModbusRequest(0x1290, 20);
    await delay(150);

    // 4. Status block (FET status): 0x12B0 x 20 regs
    const statusRegs2 = await sendModbusRequest(0x12B0, 20);

    // ---- Parse cell voltages & wire resistances ----
    let cellData = {};
    let numCells = 16;
    if (cellRegs && cellRegs.length > 0) {
      const validCells = cellRegs.filter(mv => mv > 2000 && mv < 5000);
      numCells = validCells.length >= 8 ? validCells.length : 16;
      for (let i = 0; i < numCells && i < cellRegs.length; i++) {
        const mV = cellRegs[i];
        if (mV > 2000 && mV < 5000) { // valid cell voltage range 2V-5V
          cellData[`cell${i}mV`] = mV;
          cellData[`cell${i}V`] = mV / 1000.0;
          let rawR = 0;
          if (statRegs && statRegs.length > (5 + i) && statRegs[5 + i] > 0) {
            rawR = statRegs[5 + i];
          } else if (state.bmsData && state.bmsData.cellData && state.bmsData.cellData[`cell${i}R`] > 0) {
            rawR = Math.round(state.bmsData.cellData[`cell${i}R`] * 1000);
          }
          const finalR = rawR > 0 ? (rawR / 1000.0) : (state.bmsData?.cellData?.[`cell${i}R`] || null);
          if (finalR !== null && finalR !== undefined) {
            cellData[`cell${i}R`] = finalR;
          }
        }
      }
    } else if (state.bmsData && state.bmsData.cellData && Object.keys(state.bmsData.cellData).length > 0) {
      cellData = { ...state.bmsData.cellData };
      numCells = state.bmsData.packNumberOfCells || 16;
    }

    // ---- Cell average & delta voltage from 0x1240 ----
    let cellAvgV = null;
    let cellDeltaV = null;
    if (statRegs && statRegs.length >= 5) {
      if (statRegs[2] > 2000 && statRegs[2] < 5000) {
        cellAvgV = statRegs[2] / 1000.0;
      }
      if (statRegs[3] >= 0 && statRegs[3] < 1000) {
        cellDeltaV = statRegs[3] / 1000.0;
      }
    }

    // ---- Pack voltage, current & power from 0x1290 ----
    let packV = 0, packA = 0, packW = 0;
    if (rtRegs2 && rtRegs2.length >= 6) {
      // 0x1290:0x1291 -> Total Voltage (U32, mV)
      const packVmV = regsToInt32(rtRegs2[0], rtRegs2[1]);
      packV = Math.abs(packVmV) / 1000.0;

      // 0x1294:0x1295 -> Battery Current (S32, mA)
      const packAmA = regsToInt32(rtRegs2[4], rtRegs2[5]);
      packA = packAmA / 1000.0;

      // 0x1292:0x1293 -> Battery Power (S32, mW)
      const packWmW = regsToInt32(rtRegs2[2], rtRegs2[3]);
      const rawW = Math.abs(packWmW) / 1000.0;
      // ให้เครื่องหมายกำลังไฟฟ้าสอดคล้องกับกระแสไฟ: ชาร์จ = (+), จ่ายไฟ = (-)
      if (packA < -0.05) {
        packW = -rawW;
      } else if (packA > 0.05) {
        packW = rawW;
      } else {
        packW = rawW;
      }
    } else if (state.bmsData && state.bmsData.packV > 0) {
      packV = state.bmsData.packV;
      packA = state.bmsData.packA || 0;
      packW = state.bmsData.packW || 0;
    }

    // ---- Temperatures (NTC0, NTC1, NTC2) ----
    let tempNTC0 = null, tempNTC1 = null, tempNTC2 = null;
    if (rtRegs2 && rtRegs2.length >= 8 && rtRegs2[6] > 0) {
      tempNTC0 = modbusTemp(rtRegs2[6]);
      tempNTC1 = modbusTemp(rtRegs2[7]);
      tempNTC2 = tempNTC1;
    } else if (state.bmsData && state.bmsData.tempSensorValues) {
      tempNTC0 = state.bmsData.tempSensorValues.NTC0;
      tempNTC1 = state.bmsData.tempSensorValues.NTC1;
      tempNTC2 = state.bmsData.tempSensorValues.NTC2;
    }

    // ---- SOC ----
    let packSOC = (rtRegs2 && rtRegs2.length >= 12) ? (rtRegs2[11] || 0) : 0;
    if (packSOC === 0 && state.bmsData && state.bmsData.packSOC > 0) {
      packSOC = state.bmsData.packSOC;
    }

    // ---- Capacity from 0x1290 (Gaps-free PB series) ----
    let packRateCap = config.BATTERY_NOMINAL_CAP_AH || 314;
    let packBalCap = 0;
    if (rtRegs2 && rtRegs2.length >= 16) {
      const rawFullCap = regsToInt32(rtRegs2[14], rtRegs2[15]);
      if (rawFullCap > 5000 && rawFullCap < 1000000) {
        packRateCap = Math.round(rawFullCap / 100) / 10; // mAh -> Ah
      } else {
        packRateCap = config.BATTERY_NOMINAL_CAP_AH || 314;
      }

      const rawRemCap = regsToInt32(rtRegs2[12], rtRegs2[13]);
      if (rawRemCap > 0 && rawRemCap < 1000000) {
        packBalCap = Math.round(rawRemCap / 100) / 10;
      } else {
        packBalCap = Math.round(((packRateCap * packSOC) / 100) * 10) / 10;
      }
    } else if (state.bmsData) {
      packRateCap = state.bmsData.packRateCap || config.BATTERY_NOMINAL_CAP_AH || 314;
      packBalCap = state.bmsData.packBalCap || Math.round(((packRateCap * packSOC) / 100) * 10) / 10;
    }

    // ---- Cumulative cycle capacity (Cycle Cap Ah) ----
    let packCycleCap = 0;
    let rawCycleCap = 0;
    if (statusRegs2 && statusRegs2.length >= 4) {
      const raw1 = regsToInt32(statusRegs2[2], statusRegs2[3]);
      if (raw1 > 0 && raw1 < 500000000) rawCycleCap = raw1;
    }
    if (rawCycleCap === 0 && rtRegs2 && rtRegs2.length >= 20) {
      const raw2 = regsToInt32(rtRegs2[18], rtRegs2[19]);
      if (raw2 > 0 && raw2 < 500000000) rawCycleCap = raw2;
    }

    if (rawCycleCap > 0) {
      // ถ้าค่าดิบเกิน 50,000 คือหน่วย mAh -> แปลงเป็น Ah (/1000)
      // ถ้าค่าน้อยกว่า 50,000 (เช่น 6672) คือหน่วย Ah โดยตรง
      packCycleCap = rawCycleCap > 50000 ? (Math.round(rawCycleCap / 100) / 10.0) : rawCycleCap;
    } else if (state.bmsData && state.bmsData.packCycleCap > 0) {
      packCycleCap = state.bmsData.packCycleCap;
    } else {
      packCycleCap = config.BATTERY_CYCLE_CAP_AH || 6672;
    }

    // ---- Cycle count: รอบการชาร์จที่แท้จริง = cyclecap / nominalCap (เช่น 6672 / 314 = 21.2 รอบ) ----
    const nominalCapForCycle = packRateCap > 0 ? packRateCap : (config.BATTERY_NOMINAL_CAP_AH || 314);
    let packNumberCycles = (packCycleCap > 0 && nominalCapForCycle > 0)
      ? Math.round((packCycleCap / nominalCapForCycle) * 10) / 10
      : 21.2;

    // ---- FET Status ----
    let FETStatus = { charging: false, discharging: false, balancing: false };
    if (statusRegs2) {
      const fetRaw = statusRegs2[8];
      FETStatus.charging = ((fetRaw >> 8) & 0xFF) === 0x01;
      FETStatus.discharging = (fetRaw & 0xFF) === 0x01;
      FETStatus.balancing = (statusRegs2[9] || 0) > 0;
    } else if (state.bmsData && state.bmsData.FETStatus) {
      FETStatus = { ...state.bmsData.FETStatus };
    }

    // ---- Protection status ----
    const protectionStatus = {
      lowCapacity: packSOC < 10, bmsOvertemp: tempNTC0 > 65,
      packOvervolt: false, packUndervolt: false, packOvertemp: false,
      chargeOvercurrent: false, dischargeOvercurrent: false,
      cellCurrentDifference: false, packOvertemp2: false,
      packUndertemp: tempNTC0 < 0, singleCellOvervolt: false,
      singleCellUndervolt: false
    };

    const packNumberOfCells = numCells || (state.bmsData ? state.bmsData.packNumberOfCells : 16) || 16;

    const parsedData = {
      packV,
      packA,
      packW,
      packSOC,
      packRateCap,
      packBalCap,
      packCycleCap,
      packNumberOfCells,
      packNumberCycles,
      cellAvgV,
      cellDeltaV,
      tempSensorCount: 3,
      tempSensorValues: {
        NTC0: tempNTC0,
        NTC1: tempNTC1,
        NTC2: tempNTC2
      },
      bmsSWVersion: null,
      bmsOnMinutes: null,
      userData: null,
      balancerSwitch: FETStatus.balancing ? 1 : 0,
      cellData,
      FETStatus,
      protectionStatus
    };

    if (packV > 0 || packSOC > 0) {
      state.isRestoredFromDb = false;
      state.bmsData = parsedData;
      const now = Date.now();
      state.lastCachedAt = now;
      if (!state.bmsFirstDataTime) state.bmsFirstDataTime = now;
      state.bmsLastDataTime = now;
      broadcast(getCurrentState());

      // บันทึกข้อมูลลงฐานข้อมูล (ข้ามหากไม่มีข้อมูลจริง)
      dbService.insertLog(parsedData, 'real');

      console.log(`BMS: ${packV.toFixed(2)}V | ${packA.toFixed(2)}A | SOC:${packSOC}% | Cells:${packNumberOfCells} | Temp:${tempNTC0}°C`);
    } else {
      console.warn('Modbus poll: no valid voltage or SOC data received');
    }

  } catch (e) {
    console.error('Modbus poll error:', e.message);
  }
}

function startPollingLoop() {
  stopPollingLoop();
  console.log(`Starting Modbus RTU polling loop every ${config.POLL_INTERVAL_MS / 1000} seconds`);
  pollBmsModbus();
  state.pollIntervalTimer = setInterval(pollBmsModbus, config.POLL_INTERVAL_MS);
}

function stopPollingLoop() {
  if (state.pollIntervalTimer) {
    clearInterval(state.pollIntervalTimer);
    state.pollIntervalTimer = null;
  }
}

module.exports = {
  pollBmsModbus,
  startPollingLoop,
  stopPollingLoop
};
