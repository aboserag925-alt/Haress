const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

const read = (file) => fs.readFileSync(path.join(__dirname, file), 'utf8');
function fixture() {
  const frames = [];
  function element(tag) {
    return {
      tag, children: [], events: {}, attrs: {}, classList: { add() {}, remove() {} },
      append(...children) { for (const child of children) this.appendChild(child); },
      appendChild(child) { child.parent = this; this.children.push(child); },
      setAttribute(name, value) { this.attrs[name] = value; },
      addEventListener(name, cb) { this.events[name] = cb; },
      remove() { this.parent.children = this.parent.children.filter((el) => el !== this); this.parent = null; },
      focus() { this.focused = true; },
      showModal() { this.open = true; }
    };
  }
  const document = {
    body: element('body'),
    createElement(tag) {
      const node = element(tag);
      if (tag === 'iframe') frames.push(node);
      return node;
    }
  };
  const window = {};
  vm.runInNewContext(read('youtube-player.js'), { window, document });
  return { player: window.HaressYouTubePlayer, frames, body: document.body };
}

test('thumbnails never create an iframe until clicked; replacing it stops the previous embed', () => {
  const { player, frames, body } = fixture();
  const library = player.thumbnail('aAggUKw5cLI', 'درس');
  const greats = player.thumbnail('lCNSMeE23Eo', 'عظماء');
  assert.equal(player.thumbnail('../invalid', 'x'), null);
  assert.equal(frames.length, 0);
  assert.equal(library.children[0].src, 'https://i.ytimg.com/vi/aAggUKw5cLI/mqdefault.jpg');
  library.events.click();
  const first = body.children[0];
  const url = new URL(frames[0].src);
  assert.equal(url.origin, 'https://www.youtube-nocookie.com');
  assert.equal(url.pathname, '/embed/aAggUKw5cLI');
  assert.deepEqual([...url.searchParams], [['autoplay', '1'], ['playsinline', '1']]);
  assert.equal(frames[0].attrs.referrerpolicy, 'strict-origin-when-cross-origin');
  assert.equal(frames[0].attrs.allowfullscreen, '');
  assert.match(frames[0].attrs.allow, /fullscreen/);
  greats.events.click();
  assert.equal(body.children.length, 1);
  assert.equal(first.parent, null);
  assert.match(frames[1].src, /lCNSMeE23Eo/);
  const box = body.children[0].children[0];
  assert.equal(box.children.at(-1).href, 'https://www.youtube.com/watch?v=lCNSMeE23Eo');
  greats.isConnected = true;
  body.children[0].events.cancel({ preventDefault() {} });
  assert.equal(body.children.length, 0);
  assert.equal(greats.focused, true);
});

test('the Worker and Node permit only the required external YouTube resource hosts', () => {
  for (const file of ['../../src/worker/index.js', '../../server/security-headers.js']) {
    const source = read(file);
    assert.match(source, /img-src 'self' data: https:\/\/i\.ytimg\.com;/);
    assert.match(source, /frame-src https:\/\/challenges\.cloudflare\.com https:\/\/www\.youtube-nocookie\.com;/);
    assert.doesNotMatch(source, /script-src [^;]+youtube/);
  }
});
