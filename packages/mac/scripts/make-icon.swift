// Draws the 1024×1024 app icon: an engraved brass seal on bottle-green with an "ƒ".
import AppKit
let size = 1024.0
let img = NSImage(size: NSSize(width: size, height: size))
img.lockFocus()
let ctx = NSGraphicsContext.current!.cgContext
let rect = CGRect(x: 0, y: 0, width: size, height: size)
// rounded-square base (macOS icon grid: 824pt body inset 100)
let body = CGRect(x: 100, y: 100, width: 824, height: 824)
let path = CGPath(roundedRect: body, cornerWidth: 185, cornerHeight: 185, transform: nil)
ctx.addPath(path); ctx.clip()
let green = CGColor(red: 0.184, green: 0.310, blue: 0.227, alpha: 1)
let dark = CGColor(red: 0.10, green: 0.18, blue: 0.13, alpha: 1)
let grad = CGGradient(colorsSpace: CGColorSpaceCreateDeviceRGB(), colors: [green, dark] as CFArray, locations: [0, 1])!
ctx.drawRadialGradient(grad, startCenter: CGPoint(x: 430, y: 640), startRadius: 0, endCenter: CGPoint(x: 512, y: 512), endRadius: 620, options: [])
// guilloche rosette
let brass = CGColor(red: 0.69, green: 0.553, blue: 0.235, alpha: 1)
ctx.setStrokeColor(brass.copy(alpha: 0.55)!); ctx.setLineWidth(1.6)
let R = 300.0, r = -113.0, d = 210.0
ctx.beginPath()
var t = 0.0; var first = true
while t <= Double.pi * 2 * 113 / 1 / 113 * 113 { // full closure over 113 turns
  let x = (R + r) * cos(t) - d * cos((R + r) / r * t)
  let y = (R + r) * sin(t) - d * sin((R + r) / r * t)
  if first { ctx.move(to: CGPoint(x: 512 + x, y: 512 + y)); first = false } else { ctx.addLine(to: CGPoint(x: 512 + x, y: 512 + y)) }
  t += 0.01
  if t > 2 * Double.pi * 113 { break }
}
ctx.strokePath()
// seal rings
ctx.setStrokeColor(brass); ctx.setLineWidth(14)
ctx.strokeEllipse(in: CGRect(x: 512 - 215, y: 512 - 215, width: 430, height: 430))
ctx.setLineWidth(4)
ctx.strokeEllipse(in: CGRect(x: 512 - 240, y: 512 - 240, width: 480, height: 480))
ctx.setFillColor(CGColor(red: 0.937, green: 0.902, blue: 0.812, alpha: 1))
ctx.fillEllipse(in: CGRect(x: 512 - 200, y: 512 - 200, width: 400, height: 400))
// florin sign
let para = NSMutableParagraphStyle(); para.alignment = .center
let font = NSFont(name: "Georgia-Italic", size: 330) ?? NSFont.systemFont(ofSize: 330)
let attrs: [NSAttributedString.Key: Any] = [.font: font, .foregroundColor: NSColor(red: 0.18, green: 0.31, blue: 0.227, alpha: 1), .paragraphStyle: para]
NSString(string: "ƒ").draw(in: CGRect(x: 312, y: 300, width: 400, height: 400), withAttributes: attrs)
img.unlockFocus()
let tiff = img.tiffRepresentation!
let rep = NSBitmapImageRep(data: tiff)!
try! rep.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: CommandLine.arguments[1]))
