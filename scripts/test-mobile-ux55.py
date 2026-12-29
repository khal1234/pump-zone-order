"""Release gate: actual touch events in a temporary isolated mobile browser."""
from contextlib import contextmanager
from hashlib import sha256
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread
from urllib.parse import urlencode, urlsplit
import json
import mimetypes
import re

from playwright.sync_api import expect, sync_playwright, Error as BrowserError


ROOT = Path(__file__).resolve().parents[1] / 'dist'
POINTER = json.loads((ROOT / 'data/current.json').read_text(encoding='utf-8'))
RAW = (ROOT / POINTER['dataUrl'].lstrip('/')).read_text(encoding='utf-8').strip()
BODY = '{' + RAW.split(',', 1)[1]
OTHER_BODY = BODY.replace('"generatedAt":null', '"generatedAt":"synthetic QA"', 1)
assert OTHER_BODY != BODY
OTHER_HASH = sha256(OTHER_BODY.encode()).hexdigest()
OTHER_RAW = '{"contentHash":"' + OTHER_HASH + '",' + OTHER_BODY[1:]
OTHER_POINTER = {**POINTER, 'contentHash': OTHER_HASH, 'dataUrl': f'/data/{OTHER_HASH}.json'}
QA_TITLE = 'QA 가상 위치 공지 55'
QA_PATCH = {'id':'qa55','kind':'notice_new_songs','source':'notice_cron','status':'active',
            'createdAt':'2026-01-01T00:00:00Z','summary':'synthetic',
            'operations':[{'op':'add_song','title':QA_TITLE,'category':'XROSS','charts':['S15']}]}
STATE = {'other':False,'contract_fail':False,'override_fail':False,'patches':[]}
BUNDLE = 'pump-zone-verified-bundle-v2'


@contextmanager
def serve():
    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *args): pass
        def do_GET(self):
            name = urlsplit(self.path).path.lstrip('/') or 'index.html'
            if name == 'api/overrides':
                if STATE['override_fail']: return self.send_error(503)
                body, mime = json.dumps({'patches':STATE['patches']},ensure_ascii=False).encode(), 'application/json'
            elif name == 'data/current.json' and STATE['other']:
                body, mime = json.dumps(OTHER_POINTER).encode(), 'application/json'
            elif name == OTHER_POINTER['dataUrl'].lstrip('/'):
                if STATE['contract_fail']: return self.send_error(503)
                body, mime = OTHER_RAW.encode(), 'application/json'
            else:
                path = (ROOT / name).resolve()
                if not path.is_relative_to(ROOT.resolve()) or not path.is_file(): return self.send_error(404)
                body, mime = path.read_bytes(), mimetypes.guess_type(name)[0] or 'application/octet-stream'
                if name == 'index.html' and STATE.get('bad_shell'):
                    body=re.sub(rb'/assets/index-[a-zA-Z0-9_-]+\.js',b'/assets/missing-new-build.js',body)
            self.send_response(200)
            self.send_header('Content-Type', mime)
            self.send_header('Cache-Control','no-store')
            self.send_header('Content-Length',str(len(body)))
            self.end_headers()
            try: self.wfile.write(body)
            except OSError: pass
    server = ThreadingHTTPServer(('127.0.0.1',0),Handler)
    thread = Thread(target=server.serve_forever,daemon=True); thread.start()
    try: yield f'http://127.0.0.1:{server.server_port}/'
    finally: server.shutdown(); server.server_close(); thread.join()


def credit(p):
    p.locator('.credit-control:visible, .detail-credit-chip:visible').first.wait_for()
    if not p.locator('.credit-control:visible').count(): p.locator('.detail-credit-chip').tap()
    return p.locator('.credit-control:visible')


def check(p, mode, hearts, phase):
    control=credit(p)
    expect(control).to_have_attribute('data-mode',mode)
    expect(control).to_have_attribute('data-phase',phase)
    expect(control.locator('.heart-count')).to_have_text(f'{hearts}/{6 if mode=="premium" else 4}')


def hit(locator,min_width=24,min_height=44):
    locator.scroll_into_view_if_needed()
    shape=locator.evaluate('''(el,limits)=>{const r=el.getBoundingClientRect(),h=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2); return {w:r.width,h:r.height,hit:h===el||el.contains(h),ok:r.width>=limits[0]&&r.height>=limits[1]&&(h===el||el.contains(h))};}''',[min_width,min_height])
    assert shape['ok'],shape
    return shape


def mode_tap(p):
    control=credit(p);mode=control.get_attribute('data-mode');target=control.locator('.mode-control button span').nth(1 if mode=='normal' else 0);target.tap()

def same_mode_tap(p):
    control=credit(p);mode=control.get_attribute('data-mode');control.locator('.mode-control button span').nth(0 if mode=='normal' else 1).tap()


def set_hearts(p,n):
    target=credit(p).get_by_role('button',name=f'하트 {n}개로 설정');hit(target);target.tap()


def full(p):
    target=credit(p).get_by_role('button',name='하트 가득 채우기');hit(target);target.tap()


def home(p):
    if p.locator('.home-button').is_visible(): p.locator('.home-button').tap()
    else: p.locator('.brand').tap()
    p.locator('.search-box input').first.wait_for()


def choose(p,query,title):
    field=p.locator('.search-box input').filter(visible=True).first
    field.fill(query)
    match=p.locator('.result-list button').first;match.wait_for()
    assert title in match.inner_text(),query
    match.tap();p.locator('.detail-view').wait_for()
    assert title in p.locator('.detail-head h2').inner_text()


def play(p):
    b=p.locator('.play-done-button');hit(b);b.tap()
    p.locator('.hero .play-toast').wait_for()


def undo(p):
    b=p.get_by_role('button',name=re.compile('되돌리기'));hit(b);b.tap()
    p.locator('.detail-view').wait_for()


def scenario(context,site,width,height):
    p=context.new_page();errors=[];p.on('pageerror',lambda e:errors.append(str(e)))
    p.goto(site);check(p,'normal',4,'ready')
    mode_tap(p);check(p,'premium',6,'ready');mode_tap(p);check(p,'normal',4,'ready')
    choose(p,'B2','B2');check(p,'normal',4,'ready')
    mode_tap(p);check(p,'premium',6,'ready');mode_tap(p);check(p,'normal',4,'ready')
    play(p);check(p,'normal',3,'locked')
    assert p.locator('.play-toast').evaluate('e=>getComputedStyle(e).position')=='static'
    home(p);assert p.locator('.play-toast').is_visible();undo(p);check(p,'normal',4,'ready')
    play(p);check(p,'normal',3,'locked');mode_tap(p);check(p,'normal',3,'unlocked')
    mode_tap(p);check(p,'premium',6,'ready')
    set_hearts(p,2);check(p,'premium',2,'locked');same_mode_tap(p);check(p,'premium',2,'unlocked')
    same_mode_tap(p);check(p,'premium',2,'unlocked');mode_tap(p);check(p,'normal',4,'ready')
    mode_tap(p);check(p,'premium',6,'ready');set_hearts(p,5);mode_tap(p);check(p,'premium',5,'unlocked');mode_tap(p);check(p,'normal',4,'ready')
    set_hearts(p,3);set_hearts(p,4);check(p,'normal',4,'locked');p.reload();check(p,'normal',4,'locked')
    mode_tap(p);check(p,'normal',4,'unlocked');mode_tap(p);check(p,'premium',6,'ready');p.reload();check(p,'premium',6,'ready')
    full(p);check(p,'premium',6,'ready');mode_tap(p);check(p,'normal',4,'ready')
    home(p);set_hearts(p,2);check(p,'normal',2,'locked');choose(p,'B2','B2');play(p);check(p,'normal',4,'ready')
    undo(p);check(p,'normal',2,'locked');home(p)
    p.goto(site+'?'+urlencode({'song':'B2','mode':'premium','hearts':'2','chart':'D19'}))
    p.locator('.detail-view').wait_for();check(p,'premium',2,'locked');p.reload();check(p,'premium',2,'locked')
    mode_tap(p);check(p,'premium',2,'unlocked');mode_tap(p);check(p,'normal',4,'ready')
    assert 'song=' in p.url and 'mode=' not in p.url and 'hearts=' not in p.url
    p.reload();check(p,'normal',4,'ready');home(p);set_hearts(p,2);check(p,'normal',2,'locked')
    basic=p.get_by_role('button',name='BASIC MODE',exact=True);basic.tap();p.locator('.zone-title h2').wait_for()
    assert p.locator('.zone-title h2').inner_text()=='BASIC MODE'
    mode_tap(p);check(p,'normal',2,'unlocked');mode_tap(p);check(p,'premium',6,'ready')
    assert p.get_by_role('button',name=re.compile('BASIC MODE')).count()==0
    assert p.locator('.zone-grid').count()>0
    p.reload();check(p,'premium',6,'ready');home(p);full(p);check(p,'premium',6,'ready')
    premium=[]
    for n in range(1,7):
        button=credit(p).get_by_role('button',name=f'하트 {n}개로 설정');shape=hit(button);premium.append(shape['w']);button.tap();check(p,'premium',n,'locked')
    assert p.evaluate('document.documentElement.scrollWidth<=innerWidth')
    set_hearts(p,1);check(p,'premium',1,'locked');p.locator('.shortcut-only').wait_for()
    mode_tap(p);check(p,'premium',1,'unlocked');same_mode_tap(p);check(p,'premium',1,'unlocked');mode_tap(p);check(p,'normal',4,'ready');assert p.locator('.shortcut-only').count()==0
    normal=[]
    for n in range(1,5):
        button=credit(p).get_by_role('button',name=f'하트 {n}개로 설정');shape=hit(button);normal.append(shape['w']);button.tap();check(p,'normal',n,'locked')
    full(p);home(p);choose(p,'I Did It','아이 디드 잇')
    p.get_by_role('button',name='검색으로').tap();field=p.get_by_role('searchbox',name='곡 이름 검색').filter(visible=True).first
    expect(field).to_be_focused();field.fill('Come to Me');assert '컴 투 미' in p.locator('.result-list button').first.inner_text();p.go_back();p.locator('.detail-view').wait_for()
    assert not errors,errors
    print(f'PASS {width}x{height}: credit/lock/undo/deep-link/basic/search; min heart width normal {min(normal):.1f}px premium {min(premium):.1f}px',flush=True)


def cache_test(context,site):
    STATE.update(other=False,contract_fail=False,override_fail=False,patches=[QA_PATCH])
    p=context.new_page();p.goto(site);p.locator('.search-box input').first.wait_for()
    p.wait_for_function(f'!!localStorage.getItem("{BUNDLE}")')
    baseline=p.evaluate(f'localStorage.getItem("{BUNDLE}")')
    assert json.loads(baseline)['confirmed']
    choose(p,QA_TITLE,QA_TITLE);home(p)
    STATE.update(other=True,contract_fail=True,patches=[])
    p.reload();p.locator('.search-box input').first.wait_for();p.get_by_text('새 자료를 열 수 없어 마지막 저장본을 표시합니다.').wait_for()
    assert p.evaluate(f'localStorage.getItem("{BUNDLE}")')==baseline
    choose(p,QA_TITLE,QA_TITLE);home(p)
    STATE.update(contract_fail=False,override_fail=True)
    p.reload();p.locator('.search-box input').first.wait_for();p.get_by_text('새 자료를 열 수 없어 마지막 저장본을 표시합니다.').wait_for()
    assert p.evaluate(f'localStorage.getItem("{BUNDLE}")')==baseline
    choose(p,QA_TITLE,QA_TITLE);home(p)
    STATE.update(override_fail=False)
    p.reload();p.locator('.search-box input').first.wait_for()
    p.wait_for_function(f'JSON.parse(localStorage.getItem("{BUNDLE}")).raw.includes("{OTHER_HASH}")')
    assert json.loads(p.evaluate(f'localStorage.getItem("{BUNDLE}")'))['patches']==[]
    p.locator('.search-box input').first.fill(QA_TITLE);p.locator('.empty-state').wait_for()
    p.wait_for_function('!!navigator.serviceWorker.controller')
    context.set_offline(True)
    offline=context.new_page();offline.goto(site);offline.locator('.search-box input').first.wait_for()
    choose(offline,'B2','B2')
    assert OTHER_HASH in offline.evaluate(f'localStorage.getItem("{BUNDLE}")')
    print('PASS atomic verified catalog/override cache: bad contract and missing overrides keep previous pair; full pair replaces; offline retains latest',flush=True)


def partial_shell(context,site):
    STATE.update(other=False,contract_fail=False,override_fail=False,patches=[],bad_shell=False)
    page=context.new_page();page.goto(site);page.locator('.search-box input').first.wait_for()
    page.wait_for_function('!!navigator.serviceWorker.controller')
    STATE['bad_shell']=True
    page.reload();page.locator('.search-box input').first.wait_for()
    choose(page,'B2','B2')
    STATE['bad_shell']=False
    print('PASS partial new shell with missing JS keeps existing sealed UI usable',flush=True)


def main():
    with serve() as site,sync_playwright() as pw:
        browser=pw.chromium.launch(channel='msedge',headless=True,args=['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1','--proxy-server=127.0.0.1:1','--proxy-bypass-list=127.0.0.1'])
        try:
            for w,h in [(320,560),(390,640),(390,844)]:
                with browser.new_context(viewport={'width':w,'height':h},has_touch=True,is_mobile=True) as context:
                    scenario(context,site,w,h)
            with browser.new_context(viewport={'width':390,'height':640},has_touch=True,is_mobile=True) as context:
                cache_test(context,site)
            with browser.new_context(viewport={'width':390,'height':640},has_touch=True,is_mobile=True) as context:
                partial_shell(context,site)
            with browser.new_context(viewport={'width':320,'height':560},has_touch=True,is_mobile=True) as context:
                context.set_offline(True);first=context.new_page()
                try:
                    first.goto(site,timeout=5000)
                    assert not first.locator('.search-box input').count(),'cold offline unexpectedly claimed a saved catalog'
                except BrowserError as error:
                    assert 'ERR_INTERNET_DISCONNECTED' in str(error) or 'ERR_CONNECTION' in str(error),str(error)
                print('PASS first visit offline has no saved catalog',flush=True)
        finally: browser.close()


if __name__=='__main__':main()
