import { type BrowserWindow, type MenuItemConstructorOptions } from 'electron'
import * as actions from '../actions/edit'
import { isOsx } from '../../config'
import { COMMANDS } from '../../commands'
import { t } from '../../i18n'
import type Keybindings from '../../keyboard/shortcutHandler'

export default function(keybindings: Keybindings): MenuItemConstructorOptions {
  // Native separators ignore command visibility on Windows/Linux (#5884).
  const screenshotItems: MenuItemConstructorOptions[] = isOsx
    ? [
      {
        label: t('menu.edit.screenshot'),
        id: 'screenshot',
        accelerator: keybindings.getAccelerator(COMMANDS.EDIT_SCREENSHOT) ?? undefined,
        click(_menuItem, browserWindow) {
          actions.screenshot(browserWindow as BrowserWindow | undefined)
        }
      },
      { type: 'separator' }
    ]
    : []

  return {
    label: t('menu.edit.edit'),
    submenu: [
      {
        id: 'undoMenuItem',
        label: t('menu.edit.undo'),
        accelerator: keybindings.getAccelerator(COMMANDS.EDIT_UNDO) ?? undefined,
        click: (_menuItem, browserWindow) => {
          actions.editorUndo(browserWindow as BrowserWindow | undefined)
        }
      },
      {
        id: 'redoMenuItem',
        label: t('menu.edit.redo'),
        accelerator: keybindings.getAccelerator(COMMANDS.EDIT_REDO) ?? undefined,
        click: (_menuItem, browserWindow) => {
          actions.editorRedo(browserWindow as BrowserWindow | undefined)
        }
      },
      {
        type: 'separator'
      },
      // NOTE: Cut/Copy/Paste must stay native roles (no custom `click`). On
      //       macOS Electron then forwards the action to the native first
      //       responder (i.e. `Menu.sendActionToFirstResponder('paste:')`)
      //       instead of pasting into a MarkText webContents. This is what
      //       allows Cmd+V to reach editable controls in native Open/Save
      //       panels (e.g. the "Go to Folder" sheet) while a MarkText window is
      //       focused it still pastes into the editor (#5582).
      {
        id: 'cutMenuItem',
        label: t('menu.edit.cut'),
        accelerator: keybindings.getAccelerator(COMMANDS.EDIT_CUT) ?? undefined,
        role: 'cut'
      },
      {
        label: t('menu.edit.copy'),
        accelerator: keybindings.getAccelerator(COMMANDS.EDIT_COPY) ?? undefined,
        role: 'copy'
      },
      {
        id: 'pasteMenuItem',
        label: t('menu.edit.paste'),
        accelerator: keybindings.getAccelerator(COMMANDS.EDIT_PASTE) ?? undefined,
        role: 'paste'
      },
      {
        type: 'separator'
      },
      {
        label: t('menu.edit.copyAsRich'),
        accelerator: keybindings.getAccelerator(COMMANDS.EDIT_COPY_AS_RICH) ?? undefined,
        click(_menuItem, browserWindow) {
          actions.editorCopyAsRich(browserWindow as BrowserWindow | undefined)
        }
      },
      {
        label: t('menu.edit.copyAsHtml'),
        accelerator: keybindings.getAccelerator(COMMANDS.EDIT_COPY_AS_HTML) ?? undefined,
        click(_menuItem, browserWindow) {
          actions.editorCopyAsHtml(browserWindow as BrowserWindow | undefined)
        }
      },
      {
        id: 'pasteAsPlainTextMenuItem',
        label: t('menu.edit.pasteAsPlainText'),
        accelerator: keybindings.getAccelerator(COMMANDS.EDIT_PASTE_AS_PLAINTEXT) ?? undefined,
        click(_menuItem, browserWindow) {
          actions.editorPasteAsPlainText(browserWindow as BrowserWindow | undefined)
        }
      },
      {
        type: 'separator'
      },
      {
        label: t('menu.edit.selectAll'),
        accelerator: keybindings.getAccelerator(COMMANDS.EDIT_SELECT_ALL) ?? undefined,
        click(_menuItem, browserWindow) {
          actions.editorSelectAll(browserWindow as BrowserWindow | undefined)
        }
      },
      {
        type: 'separator'
      },
      {
        id: 'moveUpMenuItem',
        label: t('menu.edit.moveUp'),
        accelerator: keybindings.getAccelerator(COMMANDS.EDIT_MOVE_UP) ?? undefined,
        click(_menuItem, browserWindow) {
          actions.edit(browserWindow as BrowserWindow | undefined, 'moveUp')
        }
      },
      {
        id: 'moveDownMenuItem',
        label: t('menu.edit.moveDown'),
        accelerator: keybindings.getAccelerator(COMMANDS.EDIT_MOVE_DOWN) ?? undefined,
        click(_menuItem, browserWindow) {
          actions.edit(browserWindow as BrowserWindow | undefined, 'moveDown')
        }
      },
      {
        id: 'duplicateMenuItem',
        label: t('menu.edit.duplicate'),
        accelerator: keybindings.getAccelerator(COMMANDS.EDIT_DUPLICATE) ?? undefined,
        click(_menuItem, browserWindow) {
          actions.editorDuplicate(browserWindow as BrowserWindow | undefined)
        }
      },
      {
        id: 'createParagraphMenuItem',
        label: t('menu.edit.createParagraph'),
        accelerator: keybindings.getAccelerator(COMMANDS.EDIT_CREATE_PARAGRAPH) ?? undefined,
        click(_menuItem, browserWindow) {
          actions.editorCreateParagraph(browserWindow as BrowserWindow | undefined)
        }
      },
      {
        id: 'deleteParagraphMenuItem',
        label: t('menu.edit.deleteParagraph'),
        accelerator: keybindings.getAccelerator(COMMANDS.EDIT_DELETE_PARAGRAPH) ?? undefined,
        click(_menuItem, browserWindow) {
          actions.editorDeleteParagraph(browserWindow as BrowserWindow | undefined)
        }
      },
      {
        type: 'separator'
      },
      {
        id: 'findMenuItem',
        label: t('menu.edit.find'),
        accelerator: keybindings.getAccelerator(COMMANDS.EDIT_FIND) ?? undefined,
        click(_menuItem, browserWindow) {
          actions.editorFind(browserWindow as BrowserWindow | undefined)
        }
      },
      {
        id: 'findNextMenuItem',
        label: t('menu.edit.findNext'),
        accelerator: keybindings.getAccelerator(COMMANDS.EDIT_FIND_NEXT) ?? undefined,
        click(_menuItem, browserWindow) {
          actions.editorFindNext(browserWindow as BrowserWindow | undefined)
        }
      },
      {
        id: 'findPreviousMenuItem',
        label: t('menu.edit.findPrevious'),
        accelerator: keybindings.getAccelerator(COMMANDS.EDIT_FIND_PREVIOUS) ?? undefined,
        click(_menuItem, browserWindow) {
          actions.editorFindPrevious(browserWindow as BrowserWindow | undefined)
        }
      },
      {
        id: 'replaceMenuItem',
        label: t('menu.edit.replace'),
        accelerator: keybindings.getAccelerator(COMMANDS.EDIT_REPLACE) ?? undefined,
        click(_menuItem, browserWindow) {
          actions.editorReplace(browserWindow as BrowserWindow | undefined)
        }
      },
      {
        type: 'separator'
      },
      {
        label: t('menu.edit.findInFolder'),
        accelerator: keybindings.getAccelerator(COMMANDS.EDIT_FIND_IN_FOLDER) ?? undefined,
        click(_menuItem, browserWindow) {
          actions.findInFolder(browserWindow as BrowserWindow | undefined)
        }
      },
      {
        type: 'separator'
      },
      ...screenshotItems,
      {
        // TODO: Remove this menu entry and add it to the command palette (#1408).
        label: t('menu.edit.lineEnding'),
        submenu: [
          {
            id: 'crlfLineEndingMenuEntry',
            label: t('menu.edit.lineEndingCrlf'),
            type: 'radio',
            click(_menuItem, browserWindow) {
              actions.lineEnding(browserWindow as BrowserWindow | undefined, 'crlf')
            }
          },
          {
            id: 'lfLineEndingMenuEntry',
            label: t('menu.edit.lineEndingLf'),
            type: 'radio',
            click(_menuItem, browserWindow) {
              actions.lineEnding(browserWindow as BrowserWindow | undefined, 'lf')
            }
          }
        ]
      }
    ]
  }
}
