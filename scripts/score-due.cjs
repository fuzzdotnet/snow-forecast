#!/usr/bin/env node
// Whether today's forecasts still need logging and scoring. GitHub starts scheduled jobs hours
// late, and a daily one sometimes slipped past midnight and skipped a day. So verify.yml is
// asked to start every hour, and only the first start from 7 am Mountain does the work.
//
//   node scripts/score-due.cjs    # prints go=true or go=false (a workflow step output)
//
// ALERT_NOW sets the clock in tests (see alert-time.cjs).

const fs = require('fs');
const path = require('path');
const { mountainTime } = require('./alert-time.cjs');

const SCORE_FROM = 7; // SNOTEL's midnight readings are in by then
const LOG_DIR = path.join(__dirname, '..', 'data', 'forecast-log');

// Today's log is saved even when the scoring after it fails, so it marks the day as done.
function scoreDue(now = mountainTime(), logged = (date) => fs.existsSync(path.join(LOG_DIR, `${date}.json`))) {
  return now.hour >= SCORE_FROM && !logged(now.date);
}

if (require.main === module) console.log(`go=${scoreDue()}`);
module.exports = { scoreDue };
