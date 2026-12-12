# SHITP 1.0 中文快速上手

三分钟从零到一条 `shitp://` 链接。

---

## 0. 你需要知道的三件事

1. `shitp://` 不是浏览器能直接打开的协议。浏览器只认 http 和 https，所以 SHITP 自带一个渲染窗口。
2. 域名随便注册，全部免费，后缀只有 `.web`。注册 = 在你自己电脑上生成一把 1024 位密钥。
3. 域名没有"托管商"。你的服务器在哪，域名就在哪。密钥贴到哪台服务器，哪台服务器就是这个域名。

---

## 1. 安装

```bash
git clone https://github.com/creaddinscart/shitp-studio
cd shitp-studio
npm install -g .
shitp doctor
```

需要 Node.js 18 以上。`doctor` 打出五行 PASS 就没问题。

---

## 2. 注册一个域名

```bash
shitp check myname.web
```

只有两种回答：

```
抱歉，这个域名貌似已被注册。
```

或者：

```
是的，趁别人没注册前开始注册吧！
```

第二种就直接拿下：

```bash
shitp register myname.web --root ./site
```

输出里有两样东西必须记下来：

```
  fingerprint  shp1-ibwo6fks335uvhn2c3rrthh5i6belctygqurrvwyt4myud
  key          SHITP1-t7hio6z-5aiwzhj-...
```

- `key` 就是域名本身，丢了就再也拿不回来，官方没有任何找回通道。
- `fingerprint` 可以公开，贴到群公告、README、普通 https 页面上，让别人能核对你。

---

## 3. 本机先跑起来

不用买服务器，先在本地看效果：

```bash
shitp serve --local --root ./examples --port 4437
shitp open shitp://localhost:4437
```

第二条命令会起一个本地渲染窗口（`127.0.0.1:7677`）并打开它。这个窗口：

- 只监听回环地址，同一局域网的其他机器打不开；
- 带一次性 token，没有 token 一律 401；
- 页面里的 `localhost` 域名不会被别的用户读到。

`localhost.web` 永远不能注册，解析阶段就被拒绝，不是靠"政策禁止"。

---

## 4. 发布到有公网 IP 的服务器

**在自己电脑上：**

```bash
shitp register myname.web --root ./site --host 1.2.3.4:4437
```

把输出的 `SHITP1-...` 复制下来。

**在服务器上：**

```bash
npm install -g shitp-studio          # 或 git clone 后 npm install -g .
mkdir -p /var/www/myname
cp -r ./site/* /var/www/myname/

shitp bind myname.web               # 把密钥粘进去
shitp serve myname.web --root /var/www/myname --port 4437 --host 0.0.0.0
```

`bind` 会打出它推导出的 fingerprint。**和自己电脑上那个逐字符对一遍。** 对不上就是密钥粘贴错了。

然后放行端口，用 systemd 常驻，从另一台机器验证：

```bash
nc -vz 1.2.3.4 4437                       # 端口通不通
shitp fetch shitp://myname.web@1.2.3.4:4437/
```

完整的部署流程（防火墙、systemd、多域名、家宽、排错表）见 `docs/DEPLOY.md`。
和 nginx 共存见 `docs/NGINX.md`。

---

## 5. 访问别人的域名

`.web` 不在公共 DNS 里，所以第一次访问需要知道对方 IP：

```bash
# 方式一：直接写端点
shitp fetch shitp://shop.web@1.2.3.4:4437/

# 方式二：写进本地映射，以后直接用域名
echo '{"shop.web":"1.2.3.4:4437"}' > ~/.shitp/hosts.json
shitp open shitp://shop.web
```

第一次连接会做 trust-on-first-use：指纹记到 `~/.shitp/trust.json`，以后指纹变了会报警。看到报警就停下来核对，不要"先点继续"。

---

## 6. 中间人到底能看到什么

| 看得见 | 看不见 |
|---|---|
| 你的 IP、对方 IP | 域名 |
| 端口 4437 | 路径 |
| 字节数、时间 | 请求头 |
| 这是一条 SHITP 流 | 正文内容 |

因为域名被封在握手里面，nginx 这类中间设备**无法按域名分流**。一个域名一个端口，这是 1.0 的取舍，1.1 才做多路复用。

---

## 7. 常踩的坑

| 现象 | 原因 | 处理 |
|---|---|---|
| `connect timeout` | 端口没放行 | 系统防火墙 + 云厂商安全组都要开 |
| `connection closed by peer` | 服务器上的密钥和域名不匹配 | 重新 `shitp bind`，核对指纹 |
| 换台机器就连不上 | `.web` 没有公共解析 | 填 `hosts.json` 或设 `SHITP_RESOLVER` |
| 浏览器打不开链接 | 浏览器只认 http/https | 用 `shitp open`，别贴到浏览器地址栏 |
| 服务起来就退出 | systemd 的 `ProtectHome` 挡住了密钥目录 | `SHITP_HOME=/var/lib/shitp` |

---

## 8. 许可证一句话版本

免费用、免费看、免费注册、免费改。唯一要求：别自称官方（shit.pub / SHITP STUDIO），别卖你手里没有密钥的域名。全文见 `LICENSE`。
