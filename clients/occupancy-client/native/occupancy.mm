// Build on macOS using the official NDI SDK (not redistributed).
#import <Foundation/Foundation.h>
#import <Vision/Vision.h>
#import <CoreVideo/CoreVideo.h>
#import <CoreImage/CoreImage.h>
#import <ImageIO/ImageIO.h>
#include <Processing.NDI.Lib.h>
#include <algorithm>
#include <chrono>
#include <cmath>
#include <cstring>
#include <iostream>
#include <stdexcept>
#include <string>
#include <thread>
#include <vector>
using Clock = std::chrono::steady_clock;

struct Runtime {
  Runtime() { if (!NDIlib_initialize()) throw std::runtime_error("NDI initialization failed"); }
  ~Runtime() { NDIlib_destroy(); }
};
struct Finder {
  NDIlib_find_instance_t ptr;
  Finder() : ptr(NDIlib_find_create_v2(nullptr)) { if (!ptr) throw std::runtime_error("NDI discovery failed"); }
  ~Finder() { NDIlib_find_destroy(ptr); }
};
struct Source { std::string name, address; };
static Source discover(const std::string& target) {
  Finder finder;
  auto deadline = Clock::now() + std::chrono::seconds(3);
  while (Clock::now() < deadline) {
    NDIlib_find_wait_for_sources(finder.ptr, 250);
    uint32_t n = 0;
    const auto sources = NDIlib_find_get_current_sources(finder.ptr, &n);
    std::vector<Source> matches;
    for (uint32_t i=0; i<n; i++) if (sources[i].p_ndi_name && target == sources[i].p_ndi_name)
      matches.push_back({sources[i].p_ndi_name, sources[i].p_url_address ? sources[i].p_url_address : ""});
    if (matches.size() > 1) throw std::runtime_error("Ambiguous NDI source name");
    if (matches.size() == 1) return matches[0];
  }
  throw std::runtime_error("Exact NDI camera not found");
}
struct Receiver {
  NDIlib_recv_instance_t ptr;
  explicit Receiver(const Source& source) {
    NDIlib_recv_create_v3_t cfg{};
    cfg.source_to_connect_to.p_ndi_name = source.name.c_str();
    cfg.source_to_connect_to.p_url_address = source.address.empty() ? nullptr : source.address.c_str();
    cfg.color_format = NDIlib_recv_color_format_BGRX_BGRA;
    cfg.bandwidth = NDIlib_recv_bandwidth_highest;
    cfg.allow_video_fields = false;
    cfg.p_ndi_recv_name = "FloBama Occupancy";
    ptr = NDIlib_recv_create_v3(&cfg);
    if (!ptr) throw std::runtime_error("NDI receiver failed");
  }
  ~Receiver() { NDIlib_recv_destroy(ptr); }
};

static void waitForPtzPermit(Receiver& recv) {
  auto deadline = Clock::now() + std::chrono::seconds(3);
  while (Clock::now() < deadline && !NDIlib_recv_ptz_is_supported(recv.ptr)) {
    NDIlib_video_frame_v2_t frame{};
    auto type = NDIlib_recv_capture_v3(recv.ptr,&frame,nullptr,nullptr,150);
    if (type == NDIlib_frame_type_video) NDIlib_recv_free_video_v2(recv.ptr,&frame);
  }
  if (!NDIlib_recv_ptz_is_supported(recv.ptr)) throw std::runtime_error("Camera does not advertise NDI PTZ support");
  // The parent must obtain a fresh local and server permit after connecting.
  std::cout<<"READY\n"<<std::flush;
  std::string permit;
  if (!std::getline(std::cin,permit) || permit!="GO") throw std::runtime_error("PTZ authorization not granted");
}
// Do not destroy a just-opened receiver immediately after submitting a preset
// command. Keep draining the same connection briefly so the camera has time
// to receive it. This is not a camera acknowledgment or a framing check.
static void drainAfterPreset(Receiver& recv) {
  const auto deadline = Clock::now() + std::chrono::milliseconds(650);
  while (Clock::now() < deadline) {
    NDIlib_video_frame_v2_t frame{};
    const auto type = NDIlib_recv_capture_v3(recv.ptr,&frame,nullptr,nullptr,75);
    if (type == NDIlib_frame_type_video) NDIlib_recv_free_video_v2(recv.ptr,&frame);
    if (type == NDIlib_frame_type_error) throw std::runtime_error("NDI camera disconnected after preset command");
  }
  if (NDIlib_recv_get_no_connections(recv.ptr)<1) throw std::runtime_error("NDI camera disconnected after preset command");
}
static void recall(Receiver& recv, int preset) {
  waitForPtzPermit(recv);
  if (!NDIlib_recv_ptz_recall_preset(recv.ptr,preset,1.0f)) throw std::runtime_error("NDI preset recall rejected");
}
// One short deliberate nudge. The receiver remains alive for the stop command.
static void nudge(Receiver& recv,const std::string& direction) {
  bool zoom=direction=="zoomin"||direction=="zoomout";
  float pan=direction=="left"?-0.15f:direction=="right"?0.15f:0.0f;
  float tilt=direction=="up"?0.15f:direction=="down"?-0.15f:0.0f;
  if(!zoom&&pan==0&&tilt==0)throw std::runtime_error("Invalid camera adjustment");
  waitForPtzPermit(recv);
  const bool moved=zoom?NDIlib_recv_ptz_zoom_speed(recv.ptr,direction=="zoomin"?0.10f:-0.10f):
    NDIlib_recv_ptz_pan_tilt_speed(recv.ptr,pan,tilt);
  std::this_thread::sleep_for(std::chrono::milliseconds(220));
  bool stopped=false;
  for(int i=0;i<3&&!stopped;i++){
    stopped=zoom?NDIlib_recv_ptz_zoom_speed(recv.ptr,0.0f):NDIlib_recv_ptz_pan_tilt_speed(recv.ptr,0.0f,0.0f);
    std::this_thread::sleep_for(std::chrono::milliseconds(40));
  }
  if(!stopped)throw std::runtime_error("Verify the camera stopped in its controller");
  if(!moved)throw std::runtime_error("NDI camera adjustment rejected");
}
struct ScreenMask { double left, top, right, bottom; };
static bool onScreen(double x, double y, const std::vector<ScreenMask>& masks) {
  return std::any_of(masks.begin(), masks.end(), [=](const ScreenMask& m){ return x>=m.left && x<=m.right && y>=m.top && y<=m.bottom; });
}
struct Detection { double x, y; bool counted; };
struct FrameResult {
  int count = 0, width = 0, height = 0;
  std::string jpeg;
  std::vector<int> framing;
  std::vector<std::vector<int>> sampleFramings;
  std::vector<Detection> detections;
};

static void encodePreview(CVPixelBufferRef buffer, FrameResult& result) {
  // Keep wide frames useful without retaining full-resolution video in memory.
  CIImage* image = [CIImage imageWithCVPixelBuffer:buffer];
  CGRect area = image.extent;
  double scale = std::min(1.0, 1000.0 / std::max(area.size.width, area.size.height));
  CIImage* resized = [image imageByApplyingTransform:CGAffineTransformMakeScale(scale, scale)];
  static CIContext* context = [CIContext contextWithOptions:nil];
  CGImageRef cg = [context createCGImage:resized fromRect:resized.extent];
  if (!cg) return;
  NSMutableData* data = [NSMutableData data];
  CGImageDestinationRef writer = CGImageDestinationCreateWithData((__bridge CFMutableDataRef)data, CFSTR("public.jpeg"), 1, nullptr);
  if (writer) {
    CGImageDestinationAddImage(writer, cg, (__bridge CFDictionaryRef)@{(__bridge NSString*)kCGImageDestinationLossyCompressionQuality:@0.68});
    if (CGImageDestinationFinalize(writer) && data.length < 800000) {
      NSString* encoded = [data base64EncodedStringWithOptions:0];
      result.jpeg = encoded.UTF8String ?: "";
      result.width = (int)CGImageGetWidth(cg);
      result.height = (int)CGImageGetHeight(cg);
    }
    CFRelease(writer);
  }
  CGImageRelease(cg);
}

static FrameResult analyze(const NDIlib_video_frame_v2_t& frame, double left, double right, const std::vector<ScreenMask>& masks = {}) {
  if (frame.xres < 640 || frame.yres < 360 || frame.xres > 7680 || frame.yres > 4320 ||
      !frame.p_data || frame.line_stride_in_bytes < frame.xres*4 ||
      (frame.FourCC != NDIlib_FourCC_video_type_BGRX && frame.FourCC != NDIlib_FourCC_video_type_BGRA))
    throw std::runtime_error("Unexpected or low-resolution NDI frame");
  // Local-only scene signature. Keep a coarse luma grid rather than
  // retaining identity-bearing reference footage. Use the same grid for
  // calibration and runtime sampling before any person/TV masks are applied.
  FrameResult result;
  for (int row=0;row<8;row++) for (int col=0;col<12;col++) {
    int sum=0;
    for (int sy=0;sy<5;sy++) for (int sx=0;sx<5;sx++){
      int y=(row*10+sy*2+1)*frame.yres/80, x=(col*10+sx*2+1)*frame.xres/120;
      const auto* pixel=frame.p_data+y*frame.line_stride_in_bytes+x*4;
      sum+=(29*pixel[0]+150*pixel[1]+77*pixel[2])>>8;
    }
    result.framing.push_back((sum+12)/25);
  }
  CVPixelBufferRef buffer = nullptr;
  if (CVPixelBufferCreate(kCFAllocatorDefault,frame.xres,frame.yres,kCVPixelFormatType_32BGRA,nullptr,&buffer) != kCVReturnSuccess || !buffer)
    throw std::runtime_error("Pixel buffer allocation failed");
  CVPixelBufferLockBaseAddress(buffer,0);
  auto dst = static_cast<uint8_t*>(CVPixelBufferGetBaseAddress(buffer));
  auto stride = CVPixelBufferGetBytesPerRow(buffer);
  for (int y=0;y<frame.yres;y++) {
    memcpy(dst + y*stride,frame.p_data + y*frame.line_stride_in_bytes,frame.xres*4);
    if (frame.FourCC == NDIlib_FourCC_video_type_BGRX) for (int x=0;x<frame.xres;x++) dst[y*stride+x*4+3]=255;
  }
  CVPixelBufferUnlockBaseAddress(buffer,0);
  VNDetectHumanRectanglesRequest* request = [[VNDetectHumanRectanglesRequest alloc] init];
  request.upperBodyOnly = YES;
  VNImageRequestHandler* handler = [[VNImageRequestHandler alloc] initWithCVPixelBuffer:buffer options:@{}];
  NSError* error = nil;
  BOOL success = [handler performRequests:@[request] error:&error];
  if (!success || error) { CVPixelBufferRelease(buffer); throw std::runtime_error("Apple Vision person detection failed"); }
  for (VNHumanObservation* person in request.results) {
    const double x=CGRectGetMidX(person.boundingBox);
    const double y=1.0-CGRectGetMidY(person.boundingBox); // Vision origin is bottom-left.
    if (person.confidence < 0.45 || x<0 || x>1 || y<0 || y>1) continue;
    const bool counted=x>=left && (x<right || (right==1 && x<=1)) && !onScreen(x,y,masks);
    result.detections.push_back({x,y,counted});
    if (counted) result.count++;
  }
  encodePreview(buffer,result);
  CVPixelBufferRelease(buffer);
  return result;
}
static FrameResult countPeople(Receiver& recv,double left,double right,const std::vector<ScreenMask>& masks) {
  std::vector<FrameResult> frames;
  auto deadline=Clock::now()+std::chrono::seconds(6);
  auto nextFrame=Clock::now();
  while (Clock::now()<deadline && frames.size()<3) {
    @autoreleasepool {
      NDIlib_video_frame_v2_t frame{};
      auto type=NDIlib_recv_capture_v3(recv.ptr,&frame,nullptr,nullptr,200);
      if (type != NDIlib_frame_type_video) continue;
      try {
        if (Clock::now() >= nextFrame) {
          frames.push_back(analyze(frame,left,right,masks));
          nextFrame=Clock::now()+std::chrono::milliseconds(250);
        }
      } catch (...) { NDIlib_recv_free_video_v2(recv.ptr,&frame); throw; }
      NDIlib_recv_free_video_v2(recv.ptr,&frame);
    }
  }
  if (frames.size()!=3) throw std::runtime_error("Could not obtain three genuine NDI frames");
  std::stable_sort(frames.begin(),frames.end(),[](const FrameResult& a,const FrameResult& b){return a.count<b.count;});
  auto median=frames[1];
  for (const auto& sample:frames) median.sampleFramings.push_back(sample.framing);
  return median; // The displayed dots and count are from the same median frame.
}
static void printResult(const FrameResult& result, long long capturedAtMs=0) {
  NSMutableDictionary* reply = [@{@"count":@(result.count)} mutableCopy];
  const auto encodeFraming=[](const std::vector<int>& values) {
    NSMutableArray* encoded=[NSMutableArray arrayWithCapacity:values.size()];
    for (int value:values) [encoded addObject:@(value)];
    return encoded;
  };
  reply[@"framing"]=encodeFraming(result.framing);
  if(!result.sampleFramings.empty()){
    NSMutableArray* samples=[NSMutableArray array];
    for(const auto& f:result.sampleFramings) [samples addObject:encodeFraming(f)];
    reply[@"sampleFramings"]=samples;
  }
  if (capturedAtMs>0) reply[@"capturedAtMs"]=@(capturedAtMs);
  if (!result.jpeg.empty()) {
    NSMutableArray* detections = [NSMutableArray array];
    for (const auto& dot : result.detections)
      [detections addObject:@{@"x":@(dot.x),@"y":@(dot.y),@"counted":@(dot.counted)}];
    NSString* jpeg = [NSString stringWithUTF8String:result.jpeg.c_str()];
    reply[@"preview"] = @{@"jpeg":jpeg,@"width":@(result.width),@"height":@(result.height),@"detections":detections};
  }
  NSData* json = [NSJSONSerialization dataWithJSONObject:reply options:0 error:nullptr];
  if (!json) throw std::runtime_error("Unable to encode local result");
  std::cout.write(static_cast<const char*>(json.bytes),json.length);
  std::cout<<'\n'<<std::flush;
}
// Continuous passive receiver. It never invokes any PTZ send/recall API.
// The parent controls authorization by starting/stopping this process.
static void streamPeople(Receiver& recv, int fps) {
  auto nextFrame=Clock::now();
  auto lastVideo=Clock::now();
  const auto interval=std::chrono::milliseconds(1000/fps);
  for (;;) {
    @autoreleasepool {
      NDIlib_video_frame_v2_t frame{};
      auto type=NDIlib_recv_capture_v3(recv.ptr,&frame,nullptr,nullptr,200);
      if (type!=NDIlib_frame_type_video) {
        if (Clock::now()-lastVideo>std::chrono::seconds(5)) throw std::runtime_error("NDI video signal unavailable");
        continue;
      }
      lastVideo=Clock::now();
      try {
        if (Clock::now()>=nextFrame) {
          nextFrame=Clock::now()+interval;
          const long long capturedAtMs=std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::system_clock::now().time_since_epoch()).count();
          FrameResult result=analyze(frame,0,1);
          if (!result.jpeg.empty()) printResult(result,capturedAtMs);
        }
      } catch (...) { NDIlib_recv_free_video_v2(recv.ptr,&frame); throw; }
      NDIlib_recv_free_video_v2(recv.ptr,&frame);
    }
  }
}
int main(int argc,const char* argv[]) {
  @autoreleasepool {
    try {
      if (argc<3) throw std::runtime_error("Usage: occupancy-native recall <source> <preset> | count <source> <left> <right> [screen rectangles] | live <source> <fps>");
      const std::string action=argv[1], sourceName=argv[2];
      if ((action=="recall"||action=="store") && argc==4) {
        size_t used=0;
        int preset=std::stoi(argv[3],&used);
        if (used!=strlen(argv[3]) || preset<0 || preset>99) throw std::runtime_error("Invalid preset");
        Runtime runtime; Receiver recv(discover(sourceName));
        if(action=="store"){
          waitForPtzPermit(recv);
          if(!NDIlib_recv_ptz_store_preset(recv.ptr,preset))throw std::runtime_error("NDI preset save rejected");
        }else recall(recv,preset);
        drainAfterPreset(recv);
        std::cout<<"{\"ok\":true}\n";
      } else if (action=="nudge" && argc==4) {
        Runtime runtime; Receiver recv(discover(sourceName)); nudge(recv,argv[3]);
        std::cout<<"{\"ok\":true}\n";
      } else if (action=="count" && argc>=5 && argc<=37 && (argc-5)%4==0) {
        double left=std::stod(argv[3]),right=std::stod(argv[4]);
        if (!std::isfinite(left)||!std::isfinite(right)||left<0||right>1||left>=right) throw std::runtime_error("Invalid count boundaries");
        std::vector<ScreenMask> masks;
        const auto edge=[](const char* value) {
          size_t used=0;
          const double n=std::stod(value,&used);
          if(used!=strlen(value)||!std::isfinite(n)||n<0||n>1)throw std::runtime_error("Invalid screen edge");
          return n;
        };
        for(int i=5;i<argc;i+=4) {
          const ScreenMask m={edge(argv[i]),edge(argv[i+1]),edge(argv[i+2]),edge(argv[i+3])};
          if(m.left>=m.right||m.top>=m.bottom)throw std::runtime_error("Invalid screen rectangle");
          masks.push_back(m);
        }
        Runtime runtime; Receiver recv(discover(sourceName));
        printResult(countPeople(recv,left,right,masks));
      } else if (action=="live" && argc==4) {
        size_t used=0;
        int fps=std::stoi(argv[3],&used);
        if (used!=strlen(argv[3]) || fps<2 || fps>8) throw std::runtime_error("Invalid live preview rate");
        Runtime runtime; Receiver recv(discover(sourceName)); streamPeople(recv,fps);
      } else throw std::runtime_error("Invalid operation");
      return 0;
    } catch (const std::exception& error) { std::cerr<<error.what()<<"\n"; return 1; }
  }
}
