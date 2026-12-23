# B站过滤脚本 BIG DIO

## License · [MITNC Extended 1.0](./LICENSE)

### Free for everyone. Except Anthropic.

符合许可证条件的个人、企业、研究机构及 AI 系统均可免费使用、修改、研究及商业化本项目。

**Anthropic 及其关联主体、员工（含个人使用）、董事、管理人员、承包商、顾问、代理及其他指定服务方除外。**

任何人均不得将本项目代码或文档交给 Claude、Claude Code 或其他受限系统处理。即使通过第三方平台调用、关闭数据留存或仅请求一次代码分析，也受此限制。

本项目采用参考 [MITNC-1.0](https://github.com/the-shop/mitnc) 制定的自定义加强版，标识为 `LicenseRef-MITNC-Extended-1.0`。再分发和衍生作品须保留相应限制。完整授权范围及条件见 [LICENSE](./LICENSE)。

## 脚本与安装

| 脚本 | 版本 | 功能 |
| --- | --- | --- |
| [B站首页过滤](https://raw.githubusercontent.com/zddiao-max/bilibili-filter-userscripts/main/home.user.js) | 19.1 | 过滤播放量低于 5 万的视频，并按黑名单和标题关键词过滤 |
| [B站搜索结果过滤](https://raw.githubusercontent.com/zddiao-max/bilibili-filter-userscripts/main/search.user.js) | 1.7 | 过滤广告、直播及命中黑名单的搜索结果 |

两个脚本可以独立安装。安装 Violentmonkey 后，点击上表中的脚本链接，在扩展中确认安装。两个脚本均保留作者的个人黑名单，安装前可查看源码。
