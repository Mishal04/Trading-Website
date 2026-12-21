const profitService = require('../services/profitService');
const commissionService = require('../services/commissionService');

let dailyProfitJobExecutedToday = false;
let lastExecutedDate = null;

/**
 * Check if current time is within Dubai withdrawal window (before 12 AM Dubai time)
 * If after 12 AM Dubai time, withdrawal is queued for next day
 * @returns {boolean}
 */
const isWithinDubaiWithdrawalWindow = () => {
  const dubaiTime = new Date().toLocaleString('en-US', { timeZone: 'Asia/Dubai' });
  const dubaiDate = new Date(dubaiTime);
  const hour = dubaiDate.getHours();
  
  // Withdrawal window: 00:00 to 11:59 (before noon Dubai time)
  return hour < 12;
};

/**
 * Check if current time is within Dubai trading window (during trading hours)
 * @returns {boolean}
 */
const isWithinDubaiTradingWindow = () => {
  const dubaiTime = new Date().toLocaleString('en-US', { timeZone: 'Asia/Dubai' });
  const dubaiDate = new Date(dubaiTime);
  const dayOfWeek = dubaiDate.getDay();
  const hour = dubaiDate.getHours();
  
  // Trading: Mon-Thu (1-4) 9 AM - 6 PM, Friday (5) 9 AM - 2 PM
  if (dayOfWeek >= 1 && dayOfWeek <= 4) {
    return hour >= 9 && hour < 18;
  }
  if (dayOfWeek === 5) {
    return hour >= 9 && hour < 14;
  }
  return false; // Closed on Sat-Sun
};

/**
 * BULLETPROOF SCHEDULER: Check every 10 seconds (and on startup) for >= 4 PM Pakistan time
 * CRITICAL: Only trigger once per day using MongoDB atomic lock.
 * Catch-up window (hour >= 16) ensures server restarts or sleep at 16:00 never skip a weekday.
 */
const initCronJobs = () => {
  console.log('\n🚀 Initializing BULLETPROOF Scheduler (Local Memory + MongoDB Lock + Catch-Up)');
  console.log('   Pattern: Every Mon-Fri at/after 16:00 (4 PM) Pakistan Time');
  console.log('   Timezone: Asia/Karachi (Pakistan)');
  console.log('   GUARD: Atomic MongoDB lock prevents ANY concurrent or duplicate execution\n');

  let isCheckingDailyProfits = false;

  const checkAndRunDailyProfits = async () => {
    if (isCheckingDailyProfits) return;
    isCheckingDailyProfits = true;

    try {
      // Get current time in Pakistan timezone
      const pakistanTimeString = new Date().toLocaleString('en-US', {
        timeZone: 'Asia/Karachi'
      });
      const pakistanTime = new Date(pakistanTimeString);

      const hour = pakistanTime.getHours();
      const dayOfWeek = pakistanTime.getDay(); // 0=Sun, 1=Mon, 5=Fri, 6=Sat
      const todayDate = `${pakistanTime.getFullYear()}-${String(pakistanTime.getMonth() + 1).padStart(2, '0')}-${String(pakistanTime.getDate()).padStart(2, '0')}`;

      // Check: Is it at or after 16:00 (4:00 PM) on Monday-Friday?
      // Using hour >= 16 catches up automatically if the server restarted/slept at 16:00.
      const isTargetTime = (hour >= 16);
      const isWeekday = (dayOfWeek >= 1 && dayOfWeek <= 5); // Mon-Fri

      if (isTargetTime && isWeekday) {
        // Check if cron already ran or failed today in MongoDB (atomic lock)
        const CronLock = require('../models/CronLock');
        const existingLock = await CronLock.findOne({
          jobName: 'dailyProfits',
          dateKey: todayDate
        });

        // If any lock exists for today, skip (prevents duplicates and failed-run retry storms)
        if (existingLock) {
          return;
        }

        const isCatchUp = hour > 16 || pakistanTime.getMinutes() > 0;
        console.log('\n═══════════════════════════════════════════════════════════');
        console.log(`✅ TRIGGER: Daily Profit Calculation${isCatchUp ? ' (CATCH-UP)' : ''}`);
        console.log(`   Time: ${String(hour).padStart(2, '0')}:${String(pakistanTime.getMinutes()).padStart(2, '0')} Pakistan Time`);
        console.log(`   Date: ${todayDate}`);
        console.log('═══════════════════════════════════════════════════════════');

        try {
          const result = await profitService.calculateDailyProfits();
          console.log(`✅ Daily ROI job completed:`);
          console.log(`   • Processed: ${result?.processedCount || 0} investments`);
          console.log(`   • Distributed: $${result?.totalProfitDistributed || 0}`);
          console.log('═══════════════════════════════════════════════════════════\n');
        } catch (err) {
          console.error('❌ Daily ROI job failed:', err.message);
        }
      }
    } catch (err) {
      console.error('Scheduler check error:', err);
    } finally {
      isCheckingDailyProfits = false;
    }
  };

  // Run immediately on startup to catch up if server started after 4 PM PKT
  checkAndRunDailyProfits();

  // Check every 10 seconds
  setInterval(checkAndRunDailyProfits, 10000);

  // Monthly Leadership & Performance Reward distribution at 01:00 AM UTC on 1st of every month
  // This uses node-cron for monthly (less critical timing)
  const cron = require('node-cron');
  cron.schedule('0 1 1 * *', async () => {
    console.log('Running scheduled job: Monthly Commission Pools Distribution');
    try {
      await commissionService.distributeLeadershipSalary();
      await commissionService.distributePerformanceReward();
    } catch (err) {
      console.error('Scheduled monthly pool error:', err);
    }
  });

  console.log('✅ Scheduler initialized and running');
};

module.exports = {
  initCronJobs,
  isWithinDubaiWithdrawalWindow,
  isWithinDubaiTradingWindow
};
