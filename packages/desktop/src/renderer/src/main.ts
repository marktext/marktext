import { createApp, type App } from 'vue'
import { createRouter, createWebHashHistory } from 'vue-router'
import bootstrapRenderer from './bootstrap'
import axios from './axios'
import pinia from './store'
import './assets/symbolIcon'

import {
  ElButton,
  ElCol,
  ElDialog,
  ElDivider,
  ElForm,
  ElIcon,
  ElInputNumber,
  ElPopover,
  ElRow,
  ElSwitch,
  ElTabs,
  ElText,
  ElTooltip,
  ElTree
} from 'element-plus'
import 'element-plus/es/components/button/style/css'
import 'element-plus/es/components/col/style/css'
import 'element-plus/es/components/dialog/style/css'
import 'element-plus/es/components/divider/style/css'
import 'element-plus/es/components/form/style/css'
import 'element-plus/es/components/form-item/style/css'
import 'element-plus/es/components/icon/style/css'
import 'element-plus/es/components/input-number/style/css'
import 'element-plus/es/components/popover/style/css'
import 'element-plus/es/components/row/style/css'
import 'element-plus/es/components/switch/style/css'
import 'element-plus/es/components/tab-pane/style/css'
import 'element-plus/es/components/tabs/style/css'
import 'element-plus/es/components/text/style/css'
import 'element-plus/es/components/tooltip/style/css'
import 'element-plus/es/components/tree/style/css'
import 'element-plus/es/components/notification/style/css'
import 'element-plus/es/components/message-box/style/css'

import i18nPlugin from './i18n'

import services from './services/index'
import routes from './router'
import Main from './Main.vue'

import './assets/styles/index.css'
import './assets/styles/printService.css'


window.marktext = {}
bootstrapRenderer()


const app: App<Element> = createApp(Main)

app.use(ElButton)
app.use(ElCol)
app.use(ElDialog)
app.use(ElDivider)
app.use(ElForm)
app.use(ElIcon)
app.use(ElInputNumber)
app.use(ElPopover)
app.use(ElRow)
app.use(ElSwitch)
app.use(ElTabs)
app.use(ElText)
app.use(ElTooltip)
app.use(ElTree)

const envType = window.marktext?.env?.type as string | undefined

const router = createRouter({
  history: createWebHashHistory(),
  // Use hash routing for Electron file URLs.
  routes: routes(envType)
})

app.use(router)
app.use(pinia)
app.use(i18nPlugin)

app.config.globalProperties.$http = axios

;(services as unknown as Array<Record<string, unknown> & { name: string }>).forEach((s) => {
  app.config.globalProperties['$' + s.name] = s[s.name]
})

app.mount('#app')
