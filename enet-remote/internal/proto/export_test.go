package proto

// SetLocalNets는 시험에서 네트워크 목록 함수를 바꾸고, 되돌리는 함수를 돌려줍니다.
func SetLocalNets(f func() []LocalNet) (restore func()) {
	old := localNets
	localNets = f
	return func() { localNets = old }
}

// SortVehicles는 시험에서 차량 순서 규칙을 확인할 때 씁니다.
var SortVehicles = sortVehicles
