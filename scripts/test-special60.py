import runpy, json
from pathlib import Path
from urllib.parse import urlencode
from playwright.sync_api import sync_playwright
ns=runpy.run_path(str(Path(__file__).with_name('test-mobile-ux55.py')))
c=json.loads(ns['RAW']);f=c['finder'];samples=[]
for kind in ['숏컷','풀송','리믹스']:
    for title in f['channelSongs'][kind]:
        charts=[x for x in c['navIndex']['chartsOf'].get(title,[]) if x.startswith(('S','D'))]
        if charts: samples.append((title, charts[0])); break
ordinary='러브 이즈 어 데인저 존 2 (Try To B.P.M)'
with ns['serve']() as site, sync_playwright() as pw:
    b=pw.chromium.launch(channel='msedge',headless=True,args=['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1','--proxy-server=127.0.0.1:1','--proxy-bypass-list=127.0.0.1'])
    try:
        for w,h in [(320,560),(390,844),(1024,768),(1440,900)]:
            with b.new_context(viewport={'width':w,'height':h},has_touch=w<600,is_mobile=w<600) as context:
                p=context.new_page()
                for title,chart in samples:
                    p.goto(site+'?'+urlencode({'song':title,'chart':chart,'mode':'premium','hearts':6}));p.locator('.chart-card36').first.wait_for()
                    assert p.locator('.chart-channel60').count()>0,(title,chart)
                    assert p.locator('.chart-missing36').count()==0,title
                    assert '난이도존 대상 아님' in p.locator('.gone-note').inner_text(),title
                    assert p.locator('.route-groups').count()>=2,title
                p.goto(site+'?'+urlencode({'song':ordinary,'chart':'S16','mode':'premium','hearts':6}));p.locator('.chart-card36').first.wait_for()
                assert p.locator('.chart-missing36').count()>0 and p.locator('.chart-channel60').count()==0
                p.goto(site);p.locator('.search-box input:visible').first.fill('B2');p.locator('.result-list button').first.click();p.locator('.detail-view').wait_for();p.goto(site);p.locator('.recent-chips button').first.wait_for();style=p.locator('.recent-chips button').first.evaluate('(b)=>[getComputedStyle(b).fontWeight,getComputedStyle(b).fontSize,b.getBoundingClientRect().height]');assert style==['700','13px',44],style
                print('PASS',w,h,'three channel types, ordinary unknown, recent chips',style,flush=True)
    finally:b.close()
