import { expect, it } from 'vitest'
import { iphoneModel } from '../src/main/companion/phoneModel'

it.each([
  ['iPhone12,1', 'iPhone 11'],
  ['iPhone12,8', 'iPhone SE (2nd generation)'],
  ['iPhone14,6', 'iPhone SE (3rd generation)'],
  ['iPhone18,1', 'iPhone 17 Pro'],
  ['iPhone18,4', 'iPhone Air'],
  ['iPhone18,5', 'iPhone 17e'],
  ['iPhone19,2', 'iPhone 18 Pro'],
  ['iPhone19,3', 'iPhone 18 Pro Max'],
  ['iPhone19,7', 'iPhone 18 Pro Max'],
  ['iPhone19,4', 'iPhone Duo'],
])('maps the Xcode identifier %s to %s', (identifier, name) => {
  expect(iphoneModel(identifier)).toBe(name)
})

it.each(['iPhone999,1', '', 'arm64', 'x86_64', '__proto__', 'constructor', null, 42, {}])('uses iPhone for an unknown or invalid identifier %s', identifier => {
  expect(iphoneModel(identifier)).toBe('iPhone')
})
