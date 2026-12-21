# Preparing videos for Bilibili

Create a UTF-8 JSON file per new video. Paths are relative to the specification. Specify a title, category, one to ten distinct tags and a boolean AI declaration. Cover, description and collection are optional. The default notification preference is `keep`. Use `off` to request a reminder to check the no-update option in the creator UI.

```json
{
  "video": "finished.mp4",
  "cover": "cover.jpg",
  "title": "After school",
  "description": "Animation and making-of",
  "category": "动画",
  "tags": ["动画", "幕后制作"],
  "ai": true
}
```

```sh
chatpost bilibili prepare episode.json --out deliveries --dry-run --output json -I
chatpost bilibili prepare episode.json episode2.json --out deliveries --output json -I
chatpost bilibili check deliveries/* --output json -I
chatpost bilibili extension ./chatpost-assistant -I
```

Each output contains post.json, video.mp4 and an optional JPEG or PNG cover. Use trusted specifications and media. The CLI checks headers, sizes and hashes. Watch the finished video before uploading. Identical bundles can be reused locally. Conflicts require a separate destination. Local checks do not inspect your online drafts.

Optionally load the exported extension directory as an unpacked extension in Chrome. Open the Bilibili creator center's new video form and click the extension. Select a single bundle directory before uploading, verify the account and contents, and confirm the video upload. Wait for the site to report completion before filling blank fields. If the site controls differ, manually drag in video.mp4, then check the metadata. Already attached files, video replacements, navigation and multiple parts invalidate automatic filling. Check the category, both cover ratios, tags, AI declaration, collection, notifications and timing. Save your draft in the creator UI. Reopen it from the draft list before retrying an uncertain upload.

The helper does not edit existing drafts, change published videos, submit, or schedule posts. No credentials are exported. The files can also be used without installing the extension.
