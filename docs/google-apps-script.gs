// Google Apps Script Web App for HACHIHI PC Setup Logs
// Deploy steps:
// 1. Open Google Sheets -> Extensions -> Apps Script
// 2. Paste this code.
// 3. Open Project Settings -> Script Properties -> Add property:
//    Name: GAS_SECRET   Value: <same secret as GAS_SECRET in Vercel>
// 4. Deploy -> New deployment -> Web app:
//    - Execute as: Me
//    - Who has access: Anyone
// 5. Copy the Web app URL and set GAS_WEBHOOK_URL in Vercel Environment Variables.

function doPost(e) {
  try {
    var raw = e && e.postData && e.postData.contents ? e.postData.contents : '{}';
    var data = JSON.parse(raw);

    var expectedSecret = PropertiesService.getScriptProperties().getProperty('GAS_SECRET') || '';
    if (expectedSecret && data.secret !== expectedSecret) {
      return ContentService.createTextOutput(JSON.stringify({ ok: false, error: 'Unauthorized' }))
        .setMimeType(ContentService.MimeType.JSON);
    }

    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var sheet = ss.getSheetByName('Logs') || ss.insertSheet('Logs');

    if (sheet.getLastRow() === 0) {
      sheet.appendRow([
        'Time (VN)',
        'Time (ISO)',
        'Event',
        'Device',
        'Location',
        'Country',
        'IP',
        'File',
        'Apps Count',
        'Apps',
        'Timezone',
        'Referrer'
      ]);
      sheet.getRange(1, 1, 1, 12).setFontWeight('bold');
    }

    var appsText = Array.isArray(data.apps) ? data.apps.join(', ') : '';
    sheet.appendRow([
      data.timeLocal || '',
      data.time || '',
      data.event || 'visit',
      data.device || '',
      data.location || '',
      data.country || '',
      data.ip || '',
      data.file || '',
      data.appsCount || 0,
      appsText,
      data.timezone || '',
      data.referrer || ''
    ]);

    return ContentService.createTextOutput(JSON.stringify({ ok: true }))
      .setMimeType(ContentService.MimeType.JSON);
  } catch (err) {
    return ContentService.createTextOutput(JSON.stringify({ ok: false, error: String(err) }))
      .setMimeType(ContentService.MimeType.JSON);
  }
}
