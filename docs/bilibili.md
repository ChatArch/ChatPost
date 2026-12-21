# B 站视频投稿准备

`chatpost bilibili` 从本地终版和稿件信息生成一个独立目录。可选的 Chrome 扩展在你点击时协助新稿上传与填表。使用创作中心当前账号，CLI 不读取浏览器凭据。

## 准备和复核

为每条稿件写一份 UTF-8 JSON。媒体路径相对这份文件，视频为 MP4，封面可省略，支持 PNG 和 JPEG。只使用你信任的描述文件，先检查视频与账号。标题、分区、标签、是否含 AI 内容由你指定。简介与合集可省略。notify 默认 keep，off 是希望不生成更新推送的提醒，仍需在平台核实。

```json
{
  "video": "finished.mp4",
  "cover": "cover.jpg",
  "title": "放学后的小实验",
  "description": "正片与幕后制作过程",
  "tags": ["动画", "幕后制作"],
  "category": "动画",
  "ai": true,
  "collection": "",
  "notify": "keep"
}
```

```sh
chatpost bilibili prepare episode.json --out deliveries --dry-run --output json -I
chatpost bilibili prepare episode.json episode2.json --out deliveries --output json -I
chatpost bilibili check deliveries/* --output json -I
chatpost bilibili extension ./chatpost-assistant -I
```

每个目录以视频摘要标识，只含 post.json、video.mp4 和可选的封面。命令核对文件头、大小及摘要，不能替代播放验收。重复运行会复用完全一致的目录。视频相同而标题等信息不同会拒绝覆盖，另选输出目录保留两个版本。重复检测只覆盖本地包，无法判断账号是否已投稿。

## 交给浏览器

打开 Chrome 扩展管理页，用“加载已解压的扩展程序”选择导出的助手目录。进入 B 站创作中心的新视频投稿页，点击插件图标，只选一份准备好的子目录，先选包再传片。确认稿件、账号和素材后再开始上传。页面变化、控件不明确或标签未接受时，保留页面内容，按面板提示核对未完成项。选包前已经上传、替换视频、增加分 P 或换页后，助手停止填写。核对两种封面裁切、声明、分区、合集、通知与定时状态。保存草稿后从草稿箱重新打开验证。提交结果不明时先核对稿件列表与草稿箱，不重复上传。

扩展不接管旧草稿或已投稿视频。存草稿、定时发布和投稿由操作人决定。没有安装扩展时可以直接把包内 MP4 和封面拖入创作中心，照 post.json 填写。
