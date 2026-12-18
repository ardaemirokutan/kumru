# Gömülü Rust motoru. libkumru_ffi.a, kumru.h ve rust-libs.txt derlemeden önce scripts/motor.sh ile üretilir (depoya girmez).
# Kitaplık yoksa CocoaPods sessizce bağlamadan geçer (EAS 40878d20: "Undefined symbols _kumru_start"): baştan dur.
raise 'KumruEngine: libkumru_ffi.a yok; önce scripts/motor.sh ios|ios-sim' unless File.exist?(File.join(__dir__, 'libkumru_ffi.a'))
rust_libs = File.read(File.join(__dir__, 'rust-libs.txt')).split rescue []
frameworks = rust_libs.each_cons(2).select { |a, _| a == '-framework' }.map(&:last)
libraries = rust_libs.select { |a| a.start_with?('-l') }.map { |a| a[2..] }

Pod::Spec.new do |s|
  s.name           = 'KumruEngine'
  s.version        = '0.0.1'
  s.summary        = 'Embedded Rust mail engine'
  s.author         = 'Kumru'
  s.homepage       = 'https://github.com/ardaemirokutan/kumru'
  s.license        = { :type => 'MIT' }
  s.platforms      = { :ios => '15.1' }
  s.source         = { git: '' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  # C arayüzü Swift'e module.modulemap ile (import KumruFFI) açılır; başlık pod'un kendi modülüne konunca Swift
  # onu görmedi (EAS derlemesi 4d94d7e5: "cannot find 'kumru_start' in scope").
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES', 'SWIFT_INCLUDE_PATHS' => '$(PODS_TARGET_SRCROOT)' }
  s.source_files   = '*.swift'
  s.preserve_paths = ['kumru.h', 'module.modulemap']
  s.vendored_libraries = 'libkumru_ffi.a'
  # Rust'ın bağlanırken istediği sistem kitaplıkları (rustc native-static-libs notu; tahmin edilmez).
  s.frameworks     = frameworks
  s.libraries      = libraries
end
