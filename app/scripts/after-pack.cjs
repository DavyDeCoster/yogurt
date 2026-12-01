const { join } = require('node:path')

module.exports = async context => {
  if (context.electronPlatformName === 'darwin') {
    require('./mac-uuid.cjs').rewriteApp(join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`))
  } else {
    await require('./linux-launcher.cjs')(context)
  }
}
