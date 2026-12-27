"""ひとこと Hitokoto：独立桌面窗口 App 启动器与局域网 iPhone 直连服务"""
import http.server
import ipaddress
import json
import os
import re
import shutil
import socket
import subprocess
import sys
import threading
import urllib.parse
import urllib.request
import webbrowser


def find_free_port(start=18840, end=18899):
    for port in range(start, end + 1):
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
            if s.connect_ex(('127.0.0.1', port)) != 0:
                return port
    return 0


VIRTUAL_ADAPTER_KEYWORDS = (
    'clash', 'mihomo', 'meta', 'wintun', 'tun', 'tap', 'vpn',
    'vmware', 'virtualbox', 'vbox', 'hyper-v', 'vethernet', 'wsl',
    'loopback', 'tailscale', 'zerotier', 'docker', 'bluetooth', '蓝牙',
)
PREFERRED_ADAPTER_KEYWORDS = ('wlan', 'wi-fi', 'wifi', '无线', 'ethernet', '以太网')


def is_usable_lan_ip(ip_str):
    try:
        ip = ipaddress.IPv4Address(ip_str)
    except ValueError:
        return False
    if ip.is_loopback or ip.is_link_local or ip.is_multicast:
        return False
    if ip in ipaddress.IPv4Network('198.18.0.0/15'):
        return False
    return ip.is_private


def detect_lan_ip():
    """精准探测本机真实物理网卡局域网 IPv4，跳过代理 TUN (198.18.x) 与虚拟网卡"""
    candidates = []
    if os.name == 'nt':
        try:
            out = subprocess.check_output(['ipconfig'], stderr=subprocess.DEVNULL)
            text = out.decode('gbk', errors='ignore')
            adapter = ''
            for raw in text.splitlines():
                line = raw.rstrip()
                if line and not line[0].isspace() and line.endswith(':'):
                    adapter = line[:-1].strip()
                    continue
                if 'IPv4' in line and ':' in line:
                    m = re.search(r'(\d+\.\d+\.\d+\.\d+)', line.split(':', 1)[1])
                    if m:
                        ip_str = m.group(1)
                        if not is_usable_lan_ip(ip_str):
                            continue
                        lo_name = adapter.lower()
                        if any(k in lo_name for k in VIRTUAL_ADAPTER_KEYWORDS):
                            continue
                        score = 0
                        if any(k in lo_name for k in PREFERRED_ADAPTER_KEYWORDS):
                            score += 20
                        if ip_str.startswith('192.168.'):
                            score += 10
                        elif ip_str.startswith('10.'):
                            score += 6
                        elif ip_str.startswith('172.'):
                            score += 2
                        candidates.append((score, ip_str))
        except Exception:
            pass

    if candidates:
        candidates.sort(key=lambda x: x[0], reverse=True)
        return candidates[0][1]

    try:
        for info in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET):
            ip_str = info[4][0]
            if is_usable_lan_ip(ip_str):
                return ip_str
    except OSError:
        pass
    return '127.0.0.1'


def find_app_browser():
    candidates = [
        r'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe',
        r'C:\Program Files\Microsoft\Edge\Application\msedge.exe',
        r'C:\Program Files\Google\Chrome\Application\chrome.exe',
        r'C:\Program Files (x86)\Google\Chrome\Application\chrome.exe',
    ]
    for path in candidates:
        if os.path.exists(path):
            return path
    return shutil.which('msedge') or shutil.which('chrome')


def launch_desktop_window(url, app_mode=True):
    if app_mode:
        browser = find_app_browser()
        if browser:
            try:
                subprocess.Popen(
                    [browser, f'--app={url}', '--window-size=1320,860'],
                    stdout=subprocess.DEVNULL,
                    stderr=subprocess.DEVNULL,
                )
                return
            except OSError:
                pass
    webbrowser.open(url)


def lookup_jisho_words(keyword):
    """联网只读查询 Jisho 公开词典并提取假名、JLPT 等级与动词分类（断网优雅返回失败）"""
    url = f'https://jisho.org/api/v1/search/words?keyword={urllib.parse.quote(keyword)}'
    req = urllib.request.Request(url, headers={'User-Agent': 'ShadowPitchLab/1.0'})
    with urllib.request.urlopen(req, timeout=5) as resp:
        data = json.loads(resp.read().decode('utf-8'))
    items = []
    for entry in (data.get('data') or [])[:6]:
        jp_list = entry.get('japanese') or [{}]
        word = jp_list[0].get('word') or jp_list[0].get('reading') or ''
        reading = jp_list[0].get('reading') or word
        senses = entry.get('senses') or [{}]
        glosses = []
        pos_list = []
        for s in senses[:2]:
            glosses.extend(s.get('english_definitions') or [])
            pos_list.extend(s.get('parts_of_speech') or [])
        pos_str = ' '.join(pos_list).lower()
        verb_group = ''
        if 'ichidan verb' in pos_str:
            verb_group = 'ichidan'
        elif 'godan verb' in pos_str:
            verb_group = 'godan'
        elif 'suru verb' in pos_str:
            verb_group = 'suru'
        elif 'kuru verb' in pos_str:
            verb_group = 'kuru'
        jlpt_arr = entry.get('jlpt') or []
        jlpt = jlpt_arr[0].upper().replace('JLPT-', '') if jlpt_arr else ''
        items.append({
            'word': word,
            'reading': reading,
            'gloss': '; '.join(glosses[:4]),
            'pos': ', '.join(pos_list[:2]),
            'jlpt': jlpt,
            'verbGroup': verb_group,
        })
    return items


def make_handler(lan_ip, port):
    class AppRequestHandler(http.server.SimpleHTTPRequestHandler):
        def end_headers(self):
            self.send_header('Cache-Control', 'no-cache')
            super().end_headers()

        def _send_json(self, obj, status=200):
            payload = json.dumps(obj, ensure_ascii=False).encode('utf-8')
            self.send_response(status)
            self.send_header('Content-Type', 'application/json; charset=utf-8')
            self.send_header('Content-Length', str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)

        def do_GET(self):
            parsed = urllib.parse.urlparse(self.path)
            if parsed.path == '/api/lan-info':
                self._send_json({
                    'ip': lan_ip,
                    'port': port,
                    'localUrl': f'http://127.0.0.1:{port}/index.html',
                    'lanUrl': f'http://{lan_ip}:{port}/index.html' if lan_ip != '127.0.0.1' else '',
                })
                return
            if parsed.path == '/api/jp-lookup':
                qs = urllib.parse.parse_qs(parsed.query)
                q = (qs.get('q') or [''])[0].strip()
                if not q:
                    self._send_json({'ok': False, 'items': []})
                    return
                try:
                    self._send_json({'ok': True, 'items': lookup_jisho_words(q)})
                except Exception as exc:
                    self._send_json({'ok': False, 'error': str(exc), 'items': []}, status=502)
                return
            super().do_GET()

        def log_message(self, format, *args):
            return

    return AppRequestHandler


def main():
    base_dir = os.path.dirname(os.path.abspath(__file__))
    os.chdir(base_dir)
    app_mode = '--browser' not in sys.argv
    no_open = '--no-open' in sys.argv
    port = 0
    if '--port' in sys.argv:
        idx = sys.argv.index('--port')
        if idx + 1 < len(sys.argv):
            port = int(sys.argv[idx + 1])
    if not port:
        port = find_free_port()
    lan_ip = detect_lan_ip()
    handler = make_handler(lan_ip, port)
    httpd = http.server.ThreadingHTTPServer(('0.0.0.0', port), handler)

    local_url = f'http://127.0.0.1:{port}/index.html'
    lan_url = f'http://{lan_ip}:{port}/index.html'

    print('=' * 58)
    print('  ひとこと Hitokoto：桌面 App 与手机直连服务已启动')
    print(f'  电脑桌面地址（支持麦克风跟读）：{local_url}')
    if lan_ip != '127.0.0.1':
        print(f'  iPhone 同 Wi-Fi 直连地址：{lan_url}')
        print('  提示：iPhone 麦克风实时录音需 HTTPS，详见 iPhone离线安装指南.md')
    print('  按 Ctrl+C 可关闭服务。')
    print('=' * 58)

    if not no_open:
        threading.Timer(0.5, lambda: launch_desktop_window(local_url, app_mode=app_mode)).start()
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        httpd.server_close()


if __name__ == '__main__':
    main()
