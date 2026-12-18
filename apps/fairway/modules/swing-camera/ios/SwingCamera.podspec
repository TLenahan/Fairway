Pod::Spec.new do |s|
  s.name           = 'SwingCamera'
  s.version        = '1.0.0'
  s.summary        = 'Rolling pre-roll swing camera for the Fairway hub'
  s.description    = 'Films continuously into short segments and saves the window around a shot.'
  s.author         = 'Fairway'
  s.homepage       = 'https://github.com/TLenahan/Fairway'
  s.platforms      = { :ios => '16.4' }
  s.source         = { :git => '' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.source_files   = '**/*.swift'
end
