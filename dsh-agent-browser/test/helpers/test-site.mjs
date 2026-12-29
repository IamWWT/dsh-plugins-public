import { createServer } from 'node:http'

export const TEST_USER = 'agent-browser-probe'
export const TEST_PASSWORD = 'local-probe-password-7Q2z'

const SESSION_COOKIE = 'ab_session'

function page(title, body) {
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>${title}</title></head><body>${body}</body></html>`
}

function cookieOf(request, name) {
  const raw = request.headers.cookie ?? ''
  for (const part of raw.split(';')) {
    const [key, ...rest] = part.trim().split('=')
    if (key === name) return rest.join('=')
  }
  return ''
}

async function bodyOf(request) {
  const chunks = []
  for await (const chunk of request) chunks.push(chunk)
  return Buffer.concat(chunks).toString('utf8')
}

export async function startTestSite() {
  const hits = []
  const server = createServer(async (request, response) => {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1')
    hits.push(`${request.method} ${url.pathname}`)
    const send = (status, html, headers = {}) => {
      response.writeHead(status, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', ...headers })
      response.end(html)
    }

    if (request.method === 'GET' && url.pathname === '/') {
      send(200, page('探针首页', `
        <h1>探针首页</h1>
        <script>
          document.cookie = 'ab_cookie=1; path=/; max-age=86400';
          try { localStorage.setItem('ab_ls', '1') } catch (error) {}
        </script>
        <p id="done">已写入 cookie 与 localStorage</p>
      `))
      return
    }

    if (request.method === 'GET' && url.pathname === '/probe') {
      const cookiePresent = cookieOf(request, 'ab_cookie') === '1'
      send(200, page('探针读取', `
        <h1>探针读取</h1>
        <p id="cookie">cookie=${cookiePresent ? '1' : '0'}</p>
        <p id="ls">ls=<script>try { document.write(localStorage.getItem('ab_ls') || '0') } catch (error) { document.write('0') }</script></p>
      `))
      return
    }

    if (request.method === 'GET' && url.pathname === '/login') {
      send(200, page('探针登录', `
        <h1>探针登录</h1>
        <form method="post" action="/api/login">
          <label for="username">用户名</label>
          <input id="username" name="username" type="text" placeholder="请输入用户名" autocomplete="username" />
          <label for="password">密码</label>
          <input id="password" name="password" type="password" placeholder="请输入密码" autocomplete="current-password" />
          <button type="submit">登录</button>
        </form>
      `))
      return
    }

    if (request.method === 'POST' && url.pathname === '/api/login') {
      const body = new URLSearchParams(await bodyOf(request))
      const user = body.get('username') ?? ''
      const password = body.get('password') ?? ''
      if (user === TEST_USER && password === TEST_PASSWORD) {
        send(302, '', { location: '/welcome', 'set-cookie': `${SESSION_COOKIE}=ok; Path=/; HttpOnly; SameSite=Lax` })
        return
      }
      send(200, page('探针登录失败', `
        <h1>探针登录失败</h1>
        <p id="error">用户名或密码错误</p>
        <a href="/login">返回登录</a>
      `))
      return
    }

    if (request.method === 'GET' && url.pathname === '/welcome') {
      const loggedIn = cookieOf(request, SESSION_COOKIE) === 'ok'
      send(loggedIn ? 200 : 401, page(loggedIn ? '欢迎回来' : '未登录', loggedIn
        ? '<h1>欢迎回来</h1><p id="who">已登录：探针站点会员</p>'
        : '<h1>未登录</h1><p id="error">请先登录</p>'))
      return
    }

    if (request.method === 'GET' && url.pathname === '/dialog') {
      send(200, page('弹窗探针', `
        <h1>弹窗探针</h1>
        <button id="sync-alert">同步 alert</button>
        <button id="defer-alert">延迟 alert</button>
        <button id="confirm-btn">confirm</button>
        <button id="prompt-btn">prompt</button>
        <p id="result">（还没有弹窗结果）</p>
        <script>
          var out = document.getElementById('result');
          document.getElementById('sync-alert').addEventListener('click', function () {
            alert('弹窗探针：同步 alert');
            out.textContent = 'sync-alert 已返回';
          });
          // 延迟一点再弹：让点击命令本身先返回，便于单独验证「显式 dismiss」而不被阻塞语义干扰。
          document.getElementById('defer-alert').addEventListener('click', function () {
            setTimeout(function () { alert('弹窗探针：延迟 alert'); }, 80);
            out.textContent = 'defer-alert 已排程';
          });
          document.getElementById('confirm-btn').addEventListener('click', function () {
            out.textContent = 'confirm=' + confirm('弹窗探针：confirm');
          });
          document.getElementById('prompt-btn').addEventListener('click', function () {
            out.textContent = 'prompt=' + prompt('弹窗探针：prompt', '默认值');
          });
        </script>
      `))
      return
    }

    if (request.method === 'GET' && url.pathname === '/console') {
      send(200, page('控制台探针', `
        <h1>控制台探针</h1>
        <p id="marker">控制台探针页</p>
        <script>
          console.log('console探针：log 一条');
          console.warn('console探针：warn 一条');
          console.error('console探针：error 一条');
          // 运行时未捕获异常（走 Runtime.exceptionThrown，不是 consoleAPICalled）。
          setTimeout(function () { throw new Error('console探针：运行时异常'); }, 50);
        </script>
      `))
      return
    }

    if (request.method === 'GET' && url.pathname === '/drag') {
      send(200, page('拖拽探针', `
        <h1>拖拽探针</h1>
        <ul id="list">
          <li class="item" id="item-a">项目 A</li>
          <li class="item" id="item-b">项目 B</li>
        </ul>
        <p id="hint">把 A 拖到 B 上</p>
        <script>
          // 只记录**鼠标事件序列**（mousedown/mousemove/mouseup/mouseover）：
          // 本页刻意不实现原生 HTML5 DnD —— 那正是 browser_drag 声明的能力边界。
          window.__mouseLog = [];
          window.__hoverLog = [];
          var items = document.querySelectorAll('.item');
          for (var i = 0; i < items.length; i++) {
            (function (el) {
              el.addEventListener('mousedown', function () { window.__mouseLog.push('down:' + el.id); });
              el.addEventListener('mousemove', function () { window.__mouseLog.push('move:' + el.id); });
              el.addEventListener('mouseup', function () { window.__mouseLog.push('up:' + el.id); });
              el.addEventListener('mouseover', function () { window.__hoverLog.push(el.id); });
            })(items[i]);
          }
        </script>
      `))
      return
    }

    if (request.method === 'GET' && url.pathname === '/tall') {
      send(200, page('整页探针', `
        <h1>整页探针</h1>
        <div id="spacer" style="height: 4000px; background: linear-gradient(#eef, #fee);"></div>
        <p id="bottom-mark">页面底部标记</p>
      `))
      return
    }

    if (request.method === 'GET' && url.pathname === '/delay') {
      send(200, page('延迟文本探针', `
        <h1>延迟文本探针</h1>
        <p id="before">初始文本：还没有目标内容</p>
        <p id="target">（等待中）</p>
        <script>
          setTimeout(function () {
            document.getElementById('target').textContent = '延迟文本已到达-DelayToken42';
          }, 1000);
        </script>
      `))
      return
    }

    if (url.pathname === '/net-data.json') {
      send(200, '{"ok":true,"from":"net-data"}', { 'content-type': 'application/json; charset=utf-8' })
      return
    }

    if (request.method === 'GET' && url.pathname === '/net') {
      send(200, page('网络探针', `
        <h1>网络探针</h1>
        <p id="result">（还没发请求）</p>
        <button id="fire">发请求</button>
        <p id="missing-slot">（等 404 结果）</p>
        <script>
          // 三个同源请求：一个 200（URL 带敏感 query 键，验脱敏）、
          // 一个显式 404（验「网络列表能读到该条及其 status」）、一个图片资源（验 resourceType）。
          window.__netDone = false;
          var out = document.getElementById('result');
          var slot = document.getElementById('missing-slot');
          Promise.all([
            fetch('/net-data.json?token=***&page=2').then(function (r) { return r.status }),
            fetch('/definitely-missing-net-probe').then(function (r) { return r.status }),
            new Promise(function (resolve) {
              var img = new Image();
              img.onload = function () { resolve(img.status || 200) };
              img.onerror = function () { resolve(404) };
              img.src = '/net-missing.png';
            })
          ]).then(function (statuses) {
            out.textContent = 'statuses=' + statuses.join(',');
            slot.textContent = 'missing=' + statuses[1];
            window.__netStatuses = statuses;
            window.__netDone = true;
          });
        </script>
      `))
      return
    }

    if (request.method === 'POST' && url.pathname === '/api/upload') {
      const raw = await bodyOf(request)
      const match = /filename="([^"]*)"/.exec(raw)
      const name = match === null ? '' : match[1]
      send(200, page('上传回显', `
        <h1>上传回显</h1>
        <p id="filename">${name === '' ? '（没收到文件）' : name}</p>
      `))
      return
    }

    if (request.method === 'GET' && url.pathname === '/upload') {
      send(200, page('上传探针', `
        <h1>上传探针</h1>
        <form method="post" action="/api/upload" enctype="multipart/form-data">
          <input id="file" name="upload" type="file" />
          <button type="submit">提交</button>
        </form>
        <p id="echo">（还没有上传）</p>
        <script>
          // 选完文件立刻把文件名抄到页面上，方便用 browser_evaluate 断言「已交给页面」。
          document.getElementById('file').addEventListener('change', function () {
            var el = document.getElementById('file');
            var name = el.files && el.files.length > 0 ? el.files[0].name : '';
            document.getElementById('echo').textContent = 'selected=' + name;
          });
        </script>
      `))
      return
    }

    if (request.method === 'GET' && url.pathname === '/popup') {
      send(200, page('弹窗页签探针', `
        <h1>弹窗页签探针</h1>
        <p id="hint">点按钮会 window.open 一个新页（foreign tab）</p>
        <button id="open-popup">window.open</button>
        <p id="popup-url"></p>
        <script>
          document.getElementById('open-popup').addEventListener('click', function () {
            var win = window.open('/probe?from=popup', 'ab_probe_popup');
            document.getElementById('popup-url').textContent = 'opened=' + (win === null ? 'blocked' : 'yes');
          });
        </script>
      `))
      return
    }

    send(404, page('404', '<h1>404</h1>'))
  })

  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  const address = server.address()
  const port = typeof address === 'object' && address !== null ? address.port : 0
  return {
    url: `http://127.0.0.1:${port}`,
    hits,
    close: async () => {
      await new Promise(resolve => { server.close(resolve) })
    },
  }
}
