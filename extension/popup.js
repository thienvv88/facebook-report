(function () {
  const btnScan = document.getElementById('btnScanActive');
  const btnCopy = document.getElementById('btnCopyJson');
  const resultBox = document.getElementById('resultBox');
  const resMeta = document.getElementById('resMeta');
  const resStatus = document.getElementById('resStatus');
  let lastPayload = null;

  function fmt(n) {
    return (Number(n) || 0).toLocaleString('vi-VN');
  }

  btnScan.addEventListener('click', function () {
    btnScan.disabled = true;
    btnScan.textContent = '⏳ Đang quét...';
    resultBox.style.display = 'block';
    resMeta.textContent = 'Đang trích xuất chỉ số từ tab Facebook...';
    resStatus.textContent = '';

    chrome.runtime.sendMessage({ action: 'SCAN_ACTIVE_TAB' }, function (res) {
      btnScan.disabled = false;
      btnScan.textContent = '🔍 Quét bài FB đang mở';

      if (chrome.runtime.lastError || !res || !res.ok) {
        const msg = (res && res.errorMessage) || (chrome.runtime.lastError && chrome.runtime.lastError.message) || 'Không thể quét tab này.';
        resMeta.textContent = '⚠️ Không quét được';
        resStatus.textContent = msg;
        btnCopy.disabled = true;
        return;
      }

      const d = res.data;
      lastPayload = d;
      btnCopy.disabled = false;
      resMeta.textContent = d.pageName || 'Facebook Post';
      document.getElementById('vReact').textContent = fmt(d.reactions);
      document.getElementById('vCmt').textContent = fmt(d.comments);
      document.getElementById('vShare').textContent = fmt(d.shares);
      document.getElementById('vPost').textContent = d.viewPost > 0 ? fmt(d.viewPost) : '—';
      document.getElementById('vVideo').textContent = d.viewVideo > 0 ? fmt(d.viewVideo) : '—';
      document.getElementById('vType').textContent = (d.postType || 'post').toUpperCase();
      resStatus.textContent = 'Đã lấy dữ liệu xong. Bạn có thể bấm Copy JSON để dán vào Web App (Import JSON).';
    });
  });

  btnCopy.addEventListener('click', async function () {
    if (!lastPayload) return;
    try {
      await navigator.clipboard.writeText(JSON.stringify([lastPayload], null, 2));
      btnCopy.textContent = '✅ Đã Copy!';
      setTimeout(() => { btnCopy.textContent = '📋 Copy JSON'; }, 1500);
    } catch (e) {
      resStatus.textContent = 'Không thể copy vào clipboard: ' + e.message;
    }
  });
})();
