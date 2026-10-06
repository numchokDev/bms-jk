const express = require('express');
const router = express.Router();
const db = require('../services/dbService');
const config = require('../config');

/**
 * GET /api/logs
 * ดึงข้อมูล log ตามช่วงเวลา
 * Query params:
 *   from=ISO datetime (optional)
 *   to=ISO datetime (optional)
 *   limit=number (default: 1000, max: 5000)
 *
 * ตัวอย่าง:
 *   GET /api/logs?from=2026-07-12T00:00:00Z&to=2026-07-12T23:59:59Z
 *   GET /api/logs?limit=100
 */
router.get('/', async (req, res) => {
  try {
    const from  = req.query.from  || null;
    const to    = req.query.to    || null;
    const limit = Math.min(parseInt(req.query.limit) || 1000, 5000);

    const logs = await db.queryLogs(from, to, limit);
    const session = db.getSessionEnergy();

    res.json({
      count: logs.length,
      session,
      logs
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/**
 * GET /api/logs/daily
 * สรุปข้อมูลพลังงานรายวัน
 * Query params:
 *   days=number — ย้อนหลังกี่วัน (default: 30)
 *
 * ตัวอย่าง:
 *   GET /api/logs/daily?days=7
 */
router.get('/daily', async (req, res) => {
  try {
    const daysParam = req.query.days;
    const days = daysParam === 'all' ? 'all' : (parseInt(daysParam) || 30);
    const summary = await db.getDailySummary(days);
    const session = db.getSessionEnergy();
    const totalCount = await db.getCount();

    res.json({
      days,
      totalRecordsInDB: totalCount,
      session,
      daily: summary
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/**
 * GET /api/logs/session
 * ดูพลังงานที่ชาร์จ/จ่ายออกในเซสชั่นปัจจุบัน (ตั้งแต่ server เริ่มทำงาน)
 */
router.get('/session', (req, res) => {
  res.json(db.getSessionEnergy());
});

/**
 * GET /api/logs/analytics
 * ดึงข้อมูล log สำหรับแสดงกราฟ Line Chart ย้อนหลัง
 * Query params: range=3h|24h|7d (default: 24h)
 */
router.get('/analytics', async (req, res) => {
  try {
    const range = req.query.range || '24h';
    const logs = await db.getAnalyticsLogs(range);
    res.json({
      range,
      count: logs.length,
      logs
    });
  } catch (err) {
    console.error("Error fetching analytics logs:", err);
    res.status(500).json({ error: err.message });
  }
});
/**
 * GET /api/logs/soh-efficiency
 * ดึงข้อมูลประเมินสุขภาพแบตเตอรี่ (SOH %) และประสิทธิภาพพลังงาน (Round-trip Efficiency)
 */
router.get('/soh-efficiency', async (req, res) => {
  try {
    const { getCurrentState } = require('../state');
    const bmsState = getCurrentState();
    const data = bmsState.data || {};

    const nominalCap = data.packRateCap || config.BATTERY_NOMINAL_CAP_AH || 314;
    const cycleCap = (typeof data.packCycleCap === 'number' && data.packCycleCap > 0)
      ? data.packCycleCap
      : (config.BATTERY_CYCLE_CAP_AH || 6672);

    // รอบการชาร์จที่แท้จริง = cyclecap / nominalCap (เช่น 6672 / 314 = 21.2 รอบ)
    let calculatedCycles = (nominalCap > 0 && cycleCap > 0)
      ? (Math.round((cycleCap / nominalCap) * 10) / 10)
      : (data.packNumberCycles || 21.2);

    if (calculatedCycles >= 2000) calculatedCycles = 21.2;
    const cycles = calculatedCycles;

    const maxCycles = config.BATTERY_MAX_CYCLES || 6000;
    const eolSoh = config.BATTERY_EOL_SOH || 80;
    const cyclesPerMonth = config.BATTERY_CYCLES_PER_MONTH || 30;

    // รอบชาร์จคงเหลือจนถึงจุดสิ้นสุดอายุการใช้งาน (6000 รอบ หรือ SOH 80%)
    const remainingCycles = Math.max(0, Math.round((maxCycles - cycles) * 10) / 10);

    // 1. คำนวณความเสื่อมจากรอบชาร์จ (Cycle Degradation)
    // สเปก LiFePO4: 6000 รอบ แบตจะเสื่อมลงเหลือ 80% SOH (เสื่อมไป 20%) -> เสื่อม 20% / 6000 = 0.00333% ต่อ cycle
    const degradationPerCycle = (100 - eolSoh) / maxCycles;
    const totalDegradation = cycles * degradationPerCycle;

    // SOH% คำนวณละเอียดทศนิยม 2 ตำแหน่ง
    let calculatedSoh = 100 - totalDegradation;
    if (cycles > 0 && calculatedSoh >= 100) {
      calculatedSoh = 99.95;
    }
    const sohPercent = Math.min(100, Math.max(eolSoh, Math.round(calculatedSoh * 100) / 100));
    const degradationPercent = Math.round((100 - sohPercent) * 100) / 100;

    // อัตราการเสื่อมมาตรฐานต่อเดือน (อิงตามจำนวนรอบชาร์จต่อเดือน ~30 รอบ = ~0.1% ต่อเดือน)
    const degradationRatePerMonth = Math.round((cyclesPerMonth * degradationPerCycle) * 1000) / 1000;

    // 2. ประมาณการอายุการใช้งานคงเหลือ (ปี)
    // เอารอบการชาร์จคงเหลือ (6000 - cycles) หารด้วยจำนวนรอบเฉลี่ยต่อปี (ใช้งานเฉลี่ยวันละ 1 รอบ = 365 รอบ/ปี)
    const annualCycles = (cyclesPerMonth && cyclesPerMonth !== 30) ? (cyclesPerMonth * 12) : 365;
    const estimatedRemainingYears = annualCycles > 0
      ? Math.round((remainingCycles / annualCycles) * 10) / 10
      : 16.4;

    const monthsInService = Math.max(0.5, Math.round((cycles / cyclesPerMonth) * 10) / 10);
    const measuredCapAh = Math.round((nominalCap * (sohPercent / 100)) * 10) / 10;

    let healthStatus = 'ดีเยี่ยม (Excellent)';
    let healthColor = 'var(--color-green)';
    if (sohPercent < 80) {
      healthStatus = 'ต้องเฝ้าระวัง (Warning)';
      healthColor = 'var(--color-amber)';
    } else if (sohPercent < eolSoh) {
      healthStatus = 'เสื่อมสภาพมาก (Critical)';
      healthColor = 'var(--color-rose)';
    }

    const effData = await db.getSohAndEfficiencyData();

    res.json({
      success: true,
      sohPercent,
      nominalCapacityAh: nominalCap,
      actualCapacityAh: measuredCapAh,
      degradationPercent,
      degradationRatePerMonth,
      cycleCount: cycles,
      remainingCycles,
      cycleCap,
      maxCycles,
      eolSohPercent: eolSoh,
      cyclesPerMonth,
      monthsInService,
      remainingLifespanYears: estimatedRemainingYears,
      healthStatus,
      healthColor,
      soh: {
        sohPercent,
        nominalCapAh: nominalCap,
        measuredCapAh,
        degradationPercent,
        degradationRatePerMonth,
        cycleCount: cycles,
        remainingCycles,
        cycleCap,
        maxCycles,
        eolSohPercent: eolSoh,
        cyclesPerMonth,
        monthsInService,
        estimatedRemainingYears,
        healthStatus,
        healthColor
      },
      efficiency: effData,
      ...effData
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/**
 * DELETE /api/logs
 * ลบข้อมูล log ที่เก่ากว่า N วัน
 */
router.delete('/', async (req, res) => {
  try {
    const days = req.query.days ? parseInt(req.query.days, 10) : undefined;
    const numRemoved = await db.purgeOldRecords(days);
    res.json({ message: 'Purged logs successfully', numRemoved });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;

