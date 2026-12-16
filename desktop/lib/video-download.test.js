const test = require("node:test");
const assert = require("node:assert/strict");
const { videoDownloadUrl, videoSaveName } = require("./video-download");

test("only https video.twimg.com MP4s can be saved", () => {
  const ok = "https://video.twimg.com/ext_tw_video/1/pu/vid/720x720/clip.mp4?tag=12";
  assert.equal(videoDownloadUrl(ok), ok);
  assert.equal(videoDownloadUrl("https://video.twimg.com/amplify_video/2/vid/src/a.mp4"), "https://video.twimg.com/amplify_video/2/vid/src/a.mp4");
  assert.equal(videoDownloadUrl("http://video.twimg.com/a.mp4"), "");
  assert.equal(videoDownloadUrl("https://evil.test/a.mp4"), "");
  assert.equal(videoDownloadUrl("https://user:pass@video.twimg.com/a.mp4"), "");
  assert.equal(videoDownloadUrl("https://video.twimg.com:444/a.mp4"), "");
});

test("save names stay a single mp4 filename", () => {
  assert.equal(videoSaveName("2018-10-10 clip 111.mp4"), "2018-10-10 clip 111.mp4");
  assert.equal(videoSaveName("../secret.txt"), "secret.txt.mp4");
  assert.equal(videoSaveName("a<b>:c.mp4"), "abc.mp4");
  assert.equal(videoSaveName(""), "video.mp4");
});
