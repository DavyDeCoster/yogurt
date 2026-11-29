import { beforeEach, expect, it, vi } from 'vitest'

const run = vi.fn(() => 'Daniel Brooks\n')
vi.mock('node:child_process', () => ({ execFileSync: run }))
const fresh = async () => { vi.resetModules(); return (await import('../src/main/user')).macFullName }
beforeEach(() => run.mockClear())

it('never runs the Mac-only id -F off a Mac (Linux printed an error): the login name instead', async () => {
  expect((await fresh())('linux')).not.toBe('')
  expect(run).not.toHaveBeenCalled()
})

it("takes Windows's sign-in display name, only when it is this person's", async () => {
  const { userInfo } = await import('node:os')
  const me = userInfo().username
  const reg = (user: string) => `\r\nHKEY_LOCAL_MACHINE\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Authentication\\LogonUI\r\n    LastLoggedOnDisplayName    REG_SZ    Daniel Brooks\r\n    LastLoggedOnSAMUser    REG_SZ    AzureAD\\${user}\r\n`
  run.mockReturnValueOnce(reg(me.toUpperCase()))
  expect((await fresh())('win32')).toBe('Daniel Brooks')
  expect(run).toHaveBeenCalledWith('reg', ['query', expect.stringContaining('LogonUI')], expect.anything())
  run.mockReturnValueOnce(reg(`${me}-someone-else`))
  expect((await fresh())('win32')).toBe(me)
  run.mockImplementationOnce(() => { throw new Error('no reg') })
  expect((await fresh())('win32')).toBe(me)
})

it('asks the Mac for the full name', async () => {
  expect((await fresh())('darwin')).toBe('Daniel Brooks')
  expect(run).toHaveBeenCalledWith('id', ['-F'], expect.anything())
})
