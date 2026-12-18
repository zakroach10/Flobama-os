// Build on macOS using the official NDI SDK (not redistributed).
#import <Foundation/Foundation.h>
#import <Vision/Vision.h>
#import <CoreVideo/CoreVideo.h>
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

static void recall(Receiver& recv, int preset) {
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
  // This is a preset recall only; never save/overwrite camera presets.
  if (!NDIlib_recv_ptz_recall_preset(recv.ptr,preset,1.0f)) throw std::runtime_error("NDI preset recall rejected");
}
static int analyze(const NDIlib_video_frame_v2_t& frame, double left, double right) {
  if (frame.xres < 640 || frame.yres < 360 || frame.xres > 7680 || frame.yres > 4320 ||
      !frame.p_data || frame.line_stride_in_bytes < frame.xres*4 ||
      (frame.FourCC != NDIlib_FourCC_video_type_BGRX && frame.FourCC != NDIlib_FourCC_video_type_BGRA))
    throw std::runtime_error("Unexpected or low-resolution NDI frame");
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
  CVPixelBufferRelease(buffer);
  if (!success || error) throw std::runtime_error("Apple Vision person detection failed");
  int count=0;
  for (VNHumanObservation* person in request.results) {
    const double x=CGRectGetMidX(person.boundingBox);
    if (person.confidence >= 0.45 && x >= left && (x < right || (right == 1 && x <= 1))) count++;
  }
  return count;
}
static int countPeople(Receiver& recv,double left,double right) {
  std::vector<int> counts;
  auto deadline=Clock::now()+std::chrono::seconds(6);
  auto nextFrame=Clock::now();
  while (Clock::now()<deadline && counts.size()<3) {
    @autoreleasepool {
      NDIlib_video_frame_v2_t frame{};
      auto type=NDIlib_recv_capture_v3(recv.ptr,&frame,nullptr,nullptr,200);
      if (type != NDIlib_frame_type_video) continue;
      try {
        if (Clock::now() >= nextFrame) {
          counts.push_back(analyze(frame,left,right));
          nextFrame=Clock::now()+std::chrono::milliseconds(250);
        }
      } catch (...) { NDIlib_recv_free_video_v2(recv.ptr,&frame); throw; }
      NDIlib_recv_free_video_v2(recv.ptr,&frame);
    }
  }
  if (counts.size()!=3) throw std::runtime_error("Could not obtain three genuine NDI frames");
  std::sort(counts.begin(),counts.end());
  return counts[1];
}
int main(int argc,const char* argv[]) {
  @autoreleasepool {
    try {
      if (argc<3) throw std::runtime_error("Usage: occupancy-native recall <source> <preset> | count <source> <left> <right>");
      const std::string action=argv[1], sourceName=argv[2];
      if (action=="recall" && argc==4) {
        size_t used=0;
        int preset=std::stoi(argv[3],&used);
        if (used!=strlen(argv[3]) || preset<0 || preset>99) throw std::runtime_error("Invalid preset");
        Runtime runtime; Receiver recv(discover(sourceName)); recall(recv,preset);
        std::cout<<"{\"ok\":true}\n";
      } else if (action=="count" && argc==5) {
        double left=std::stod(argv[3]),right=std::stod(argv[4]);
        if (!std::isfinite(left)||!std::isfinite(right)||left<0||right>1||left>=right) throw std::runtime_error("Invalid count boundaries");
        Runtime runtime; Receiver recv(discover(sourceName));
        std::cout<<"{\"count\":"<<countPeople(recv,left,right)<<"}\n";
      } else throw std::runtime_error("Invalid operation");
      return 0;
    } catch (const std::exception& error) { std::cerr<<error.what()<<"\n"; return 1; }
  }
}
