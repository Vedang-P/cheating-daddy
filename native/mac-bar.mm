// Receive the entire mouse sequence on the title bar even when the parent
// ignores clicks. Only short stationary presses are passed to the HTML controls.
#import <Cocoa/Cocoa.h>
#include <node_api.h>

@interface CDGrabBar : NSPanel
@property NSPoint anchor;
@property NSPoint origin;
@property BOOL dragging;
@property BOOL pressed;
@property napi_env env;
@property napi_ref click;
@end

@implementation CDGrabBar
- (BOOL)canBecomeKeyWindow {
    return NO;
}
- (BOOL)canBecomeMainWindow {
    return NO;
}

- (void)layoutBar {
    NSRect bounds = self.parentWindow.frame;
    bounds.origin.y = NSMaxY(bounds) - self.frame.size.height;
    bounds.size.height = self.frame.size.height;
    [self setFrame:bounds display:YES];
}

- (void)detach {
    [[NSNotificationCenter defaultCenter] removeObserver:self];
    if (self.click) {
        napi_delete_reference(self.env, self.click);
        self.click = nullptr;
    }
    [self orderOut:nil];
    [self.parentWindow removeChildWindow:self];
}

- (void)sendEvent:(NSEvent *)event {
    NSWindow *parent = self.parentWindow;
    if (!parent)
        return;
    NSPoint point = [self convertPointToScreen:event.locationInWindow];
    switch (event.type) {
    case NSEventTypeLeftMouseDown:
        self.origin = parent.frame.origin;
        self.anchor = point;
        self.dragging = NO;
        self.pressed = YES;
        break;
    case NSEventTypeLeftMouseDragged: {
        if (!self.pressed)
            break;
        CGFloat dx = point.x - self.anchor.x;
        CGFloat dy = point.y - self.anchor.y;
        if (!self.dragging && hypot(dx, dy) < 3)
            break;
        self.dragging = YES;
        NSRect proposed = parent.frame;
        proposed.origin = NSMakePoint(self.origin.x + dx, self.origin.y + dy);
        for (NSScreen *screen in NSScreen.screens) {
            if (!NSPointInRect(point, screen.frame))
                continue;
            proposed.origin.y = MIN(proposed.origin.y, NSMaxY(screen.visibleFrame) - proposed.size.height);
            break;
        }
        [parent setFrameOrigin:proposed.origin];
        break;
    }
    case NSEventTypeLeftMouseUp: {
        if (!self.pressed)
            break;
        self.pressed = NO;
        if (self.dragging || !self.click)
            break;
        napi_handle_scope scope;
        if (napi_open_handle_scope(self.env, &scope) != napi_ok)
            break;
        napi_value callback, receiver, args[2];
        napi_get_reference_value(self.env, self.click, &callback);
        napi_get_undefined(self.env, &receiver);
        napi_create_double(self.env, self.anchor.x - self.origin.x, &args[0]);
        napi_create_double(self.env, NSMaxY(parent.frame) - self.anchor.y, &args[1]);
        napi_call_function(self.env, receiver, callback, 2, args, nullptr);
        napi_close_handle_scope(self.env, scope);
        break;
    }
    default:
        [super sendEvent:event];
    }
}
@end

static napi_value configure(napi_env env, napi_callback_info info) {
    napi_value args[3], result;
    size_t count = 3, size = 0;
    void *buffer = nullptr;
    double height = 0;
    napi_get_cb_info(env, info, &count, args, nullptr, nullptr);
    if (count != 3 || napi_get_buffer_info(env, args[0], &buffer, &size) != napi_ok || size != sizeof(void *) ||
        napi_get_value_double(env, args[1], &height) != napi_ok || !isfinite(height) || height < 0 || height > 300) {
        napi_throw_type_error(env, nullptr, "Invalid bar parameters");
        return nullptr;
    }
    // Accept only an actual Electron content view. Never dereference a pointer
    // supplied by JavaScript before validating it against the app's windows.
    NSWindow *parent = nil;
    for (NSWindow *candidate in NSApp.windows) {
        if ((__bridge void *)candidate.contentView == *(void **)buffer) {
            parent = candidate;
            break;
        }
    }
    if (!parent) {
        napi_throw_type_error(env, nullptr, "Unknown window handle");
        return nullptr;
    }
    for (NSWindow *child in [parent.childWindows copy]) {
        if ([child isKindOfClass:CDGrabBar.class])
            [(CDGrabBar *)child detach];
    }
    if (height) {
        CDGrabBar *bar = [[CDGrabBar alloc] initWithContentRect:NSMakeRect(0, 0, 1, height)
                                                      styleMask:NSWindowStyleMaskBorderless | NSWindowStyleMaskNonactivatingPanel
                                                        backing:NSBackingStoreBuffered
                                                          defer:NO];
        bar.env = env;
        napi_ref click;
        if (napi_create_reference(env, args[2], 1, &click) != napi_ok)
            return nullptr;
        bar.click = click;
        bar.opaque = NO;
        bar.backgroundColor = [NSColor colorWithWhite:0 alpha:0.02];
        bar.hasShadow = NO;
        bar.hidesOnDeactivate = NO;
        bar.movable = NO;
        bar.releasedWhenClosed = NO;
        [parent addChildWindow:bar ordered:NSWindowAbove];
        [bar layoutBar];
        bar.level = parent.level;
        bar.ignoresMouseEvents = NO;
        if (parent.visible)
            [bar orderFront:nil];
        NSNotificationCenter *center = NSNotificationCenter.defaultCenter;
        [center addObserver:bar selector:@selector(layoutBar) name:NSWindowDidResizeNotification object:parent];
        [center addObserver:bar selector:@selector(detach) name:NSWindowWillCloseNotification object:parent];
    }
    napi_get_undefined(env, &result);
    return result;
}

NAPI_MODULE_INIT() {
    napi_value setup;
    napi_create_function(env, "configure", NAPI_AUTO_LENGTH, configure, nullptr, &setup);
    return setup;
}
