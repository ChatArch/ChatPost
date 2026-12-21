importScripts("core.js");

chrome.action.onClicked.addListener(async ({ id: tabId, url }) => {
  if (!tabId) return;
  let error = "";
  if (!ChatPostBili.newForm(url)) {
    error = "请进入 B 站创作中心的视频新投稿页，已有稿件和草稿不支持自动填写";
  } else {
    try {
      await chrome.scripting.executeScript({
        target: { tabId }, world: "ISOLATED", files: ["core.js", "assistant.js"]
      });
    } catch {
      error = "无法打开助手，请确认在视频新投稿页并重试";
    }
  }
  await chrome.action.setBadgeText({ tabId, text: error ? "!" : "" });
  await chrome.action.setTitle({ tabId, title: error || "打开 ChatPost 草稿助手" });
});
